#!/usr/bin/env python3
"""Turn CalMac's published performance reports into route-month rows.

Two kinds of report, both PDFs with a 12-month table per route:

- Island performance packs (from September 2026): one PDF per island each month, with a
  "Summary of Scheduled, Operated, Cancelled, Late & Diverted Sailings" table per route.
- Route performance reports (October 2024 to July 2026, now archived): one PDF per route
  each month, covering all 29 routes including the small ones the island packs leave out.

The script starts from the rows already in data/calmac_route_months.csv, then reads the
reports you ask for, oldest first, so newer figures replace older ones for the same route
and month. It writes:

  data/calmac_route_months.csv   one row per route and month
  data/calmac_route_months.sql   an upsert for public.route_monthly_performance

Needs pdftotext (poppler-utils). Usage:

  python3 scripts/calmac_monthly.py                        # latest island packs
  python3 scripts/calmac_monthly.py --island "November 2026"
  python3 scripts/calmac_monthly.py --routes "October 2024,October 2025,July 2026" --island "November 2026"
"""
import argparse, csv, html, json, os, re, subprocess, sys, tempfile, time, urllib.request

PAGE = "https://corporate.calmac.co.uk/en-gb/about-us/performance-reports/island-performance/"
ROUTE_PAGE = "https://corporate.calmac.co.uk/en-gb/about-us/performance-reports/route-performance/"
# Route names as they appear in the reports, mapped to the slugs in public.routes
ALIASES = {
    "ardmhor-eriskay": "ardmhor-barra-eriskay",
    "largs-cumbrae": "largs-cumbrae-slip",
    "mallaig-small-isles": "mallaig-eigg-muck-rum-canna",
    "lochaline-fishnish": "fishnish-lochaline",
    "tarbert-loch-fyne-portavadie": "tarbert-lf-portavadie",
    "kennacraig-islay-colonsay": "kennacraig-islay-csay-oban",
    "kennacraig-islay-colonsay-oban": "kennacraig-islay-csay-oban",
    "kennacraig-islay-c-say-oban": "kennacraig-islay-csay-oban",
}
BASE = "https://corporate.calmac.co.uk"
UA = {"User-Agent": "ScotlandServiceObservatory/0.1 (monthly performance import)"}
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
          "September", "October", "November", "December"]
MON3 = [m[:3] for m in MONTHS]
NUM = r"(\d[\d,]*)"
PCT = r"(\d+(?:\.\d+)?)%"
DATE = (r"(?:(?P<y>20\d\d) (?P<m>" + "|".join(MONTHS) + r")|(?P<m3>" + "|".join(MON3) + r")-(?P<y2>\d\d))")
ROW = re.compile(DATE + r" (?P<route>[A-Za-z][A-Za-z'’ /().&-]*?[A-Za-z)]) "
                 + " ".join([NUM] * 4) + " " + PCT + " " + " ".join([NUM] * 3) + " " + PCT)


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return r.read()


def slug(s):
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", s.lower().replace("'", "").replace("’", ""))).strip("-")


def pack_links(month, page_url=PAGE):
    """(month, [(label, absolute url)]) for one month heading on a CalMac reports page."""
    page = get(page_url).decode("utf-8")
    clean = lambda x: re.sub(r"\s+", " ", re.sub("<[^>]+>", "", html.unescape(x))).replace("Opens in new window", "").strip()
    current, out = None, []
    for tag, heading, href, label in re.findall(
            r'<(h[1-6]|button)[^>]*>(.*?)</\1>|<a[^>]+href="([^"]+\.pdf)"[^>]*>(.*?)</a>', page, flags=re.S):
        if tag:
            t = clean(heading)
            if re.match(r"^[A-Z][a-z]+ \d{4}$", t):
                current = t
            elif "Archived" in t:
                current = None
        elif current:
            label = re.sub(r"( monthly)+ performance repor?t?$", "", clean(label))
            out.append((current, label, BASE + href))
    months = [m for m, _, _ in out]
    if not months:
        sys.exit(f"No reports found on {page_url}: the page layout may have changed.")
    month = month or months[0]
    if month not in months:
        sys.exit(f"No reports for {month} on {page_url}")
    return month, [(lab, url) for m, lab, url in out if m == month]


def route_slug(name):
    s = slug(name)
    return ALIASES.get(s, s)


def parse(text, island, source_url):
    rows = []
    for page in text.split("\f"):
        if "Summary of Scheduled" not in page:
            continue
        flat = re.sub(r"[ \t]+", " ", page)
        swapped = "Operated Diverted Additional" in flat  # one pack orders these columns differently
        for line in flat.split("\n"):
            for m in ROW.finditer(line):
                if m.group("y"):
                    year, mon = int(m.group("y")), MONTHS.index(m.group("m")) + 1
                else:
                    year, mon = 2000 + int(m.group("y2")), MON3.index(m.group("m3")) + 1
                v = list(m.groups())[-9:]
                op, c2, c3, canc = (int(x.replace(",", "")) for x in v[0:4])
                sched, ontime, late = (int(x.replace(",", "")) for x in v[5:8])
                add, div = (c3, c2) if swapped else (c2, c3)
                rows.append(dict(route=m.group("route").strip(), route_slug=route_slug(m.group("route")),
                                 month=f"{year}-{mon:02d}-01", island=island, scheduled=sched, operated=op,
                                 additional=add, diverted=div, cancelled=canc, on_time=ontime, late=late,
                                 reliability_pct=float(v[4]), punctuality_pct=float(v[8]), source_url=source_url))
    return rows


ROUTE_ROW = re.compile(r"^\s*(?:(?P<y>20\d\d) )?(?P<m>" + "|".join(MONTHS) + r") (?P<rest>[\d,% .]+)$")


def parse_route_report(text, source_url):
    """Rows from one route performance report. Two layouts:
    13 values: operated, additional, diverted, cancelled, cancelled after relief, reliability %,
               scheduled, on time, level 1 late, level 1 after relief, level 2 late, level 2 after relief, punctuality %
     9 values: operated, additional, diverted, cancelled, reliability %, scheduled, on time, late, punctuality %"""
    lines = [l.strip() for l in text.split("\n") if l.strip()]
    # The route name follows the "Route Performance" heading and, in older reports, a date line
    start = next((i for i, l in enumerate(lines) if l.startswith("Route Performance")), None)
    if start is None:
        return []
    name = next((l for l in lines[start + 1:start + 4] if not re.match(r"^[A-Z][a-z]{2}-\d{2,4}$", l)), None)
    if not name:
        return []
    rows, year = [], None
    for line in text.split("\n"):
        line = re.sub(r"(\d) %", r"\1%", re.sub(r"[ \t]+", " ", line))
        m = ROUTE_ROW.match(line)
        if not m:
            continue
        year = int(m.group("y")) if m.group("y") else year
        if year is None:
            continue
        toks = m.group("rest").split()
        pcts = [i for i, t in enumerate(toks) if t.endswith("%")]
        nums = lambda ts: [int(t.replace(",", "")) for t in ts]
        if len(toks) == 13 and pcts == [5, 12]:
            op, add, div, canc, _ = nums(toks[0:5])
            sched, ontime, l1, _, l2, _ = nums(toks[6:12])
            late = l1 + l2
            rel, punc = float(toks[5][:-1]), float(toks[12][:-1])
        elif len(toks) == 9 and pcts == [4, 8]:
            op, add, div, canc = nums(toks[0:4])
            sched, ontime, late = nums(toks[5:8])
            rel, punc = float(toks[4][:-1]), float(toks[8][:-1])
        else:
            continue
        mon = MONTHS.index(m.group("m")) + 1
        rows.append(dict(route=name, route_slug=route_slug(name), month=f"{year}-{mon:02d}-01", island="",
                         scheduled=sched, operated=op, additional=add, diverted=div, cancelled=canc,
                         on_time=ontime, late=late, reliability_pct=rel, punctuality_pct=punc, source_url=source_url))
    return rows


def pdf_text(url, tmp):
    time.sleep(1)  # be gentle with CalMac's site
    pdf = os.path.join(tmp, "report.pdf")
    open(pdf, "wb").write(get(url))
    return subprocess.run(["pdftotext", "-layout", pdf, "-"], capture_output=True, text=True, check=True).stdout


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--island", help='island packs month, e.g. "November 2026" (default: latest)')
    ap.add_argument("--routes", help='comma-separated route report months, oldest first, e.g. "October 2024,July 2026"')
    ap.add_argument("--fresh", action="store_true", help="ignore the rows already in data/calmac_route_months.csv")
    ap.add_argument("month", nargs="?", help=argparse.SUPPRESS)  # older usage: island month as the only argument
    args = ap.parse_args()

    merged = {}
    existing = "data/calmac_route_months.csv"
    if not args.fresh and os.path.exists(existing):
        ints = ("scheduled", "operated", "additional", "diverted", "cancelled", "on_time", "late")
        for r in csv.DictReader(open(existing)):
            for k in ints:
                r[k] = int(r[k])
            r["reliability_pct"], r["punctuality_pct"] = float(r["reliability_pct"]), float(r["punctuality_pct"])
            merged[(r["route_slug"], r["month"])] = r
        print(f"Starting from {len(merged)} rows in {existing}")
    with tempfile.TemporaryDirectory() as tmp:
        for rmonth in [m.strip() for m in (args.routes or "").split(",") if m.strip()]:
            rmonth, links = pack_links(rmonth, ROUTE_PAGE)
            print(f"Route reports, {rmonth}: {len(links)}")
            for label, url in links:
                rows = parse_route_report(pdf_text(url, tmp), url)
                if not rows:
                    print(f"  {label}: no table found")
                for r in rows:
                    merged[(r["route_slug"], r["month"])] = r
        imonth, links = pack_links(args.island or args.month)
        print(f"Island packs, {imonth}: {len(links)}")
        revised = 0
        keys = ("scheduled", "operated", "additional", "cancelled", "on_time", "late")
        for island, url in links:
            for r in parse(pdf_text(url, tmp), island, url):
                old = merged.get((r["route_slug"], r["month"]))
                if old and old["source_url"] != r["source_url"] and any(old[k] != r[k] for k in keys):
                    revised += 1
                merged[(r["route_slug"], r["month"])] = r  # newest report wins
            print(f"  {island}: parsed")
        print(f"{revised} route-months revised by the newer reports")

    rows = sorted(merged.values(), key=lambda r: (r["route_slug"], r["month"]))
    os.makedirs("data", exist_ok=True)
    fields = list(rows[0].keys())
    with open("data/calmac_route_months.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    q = lambda s: "'" + str(s).replace("'", "''") + "'"
    values = ",\n  ".join(
        f"({q(r['route_slug'])}, {q(r['month'])}, {r['scheduled']}, {r['operated']}, {r['additional']}, {r['diverted']}, "
        f"{r['cancelled']}, {r['on_time']}, {r['late']}, {r['reliability_pct']}, {r['punctuality_pct']}, {q(r['source_url'])})"
        for r in rows)
    sql = f"""-- Generated by scripts/calmac_monthly.py. Routes not yet in public.routes are skipped.
with v(route_slug, month, scheduled, operated, additional, diverted, cancelled, on_time, late, rel, punc, url) as (values
  {values}
), sources as (
  insert into public.data_sources (operator_id, title, url)
  select o.id, 'CalMac performance report', u.url
  from public.operators o, (select distinct url from v) u
  where o.slug = 'calmac'
  on conflict (url) do update set retrieved_at = now()
  returning id, url
)
insert into public.route_monthly_performance
  (route_id, month, scheduled, operated, additional, diverted, cancelled, on_time, late, reliability_pct, punctuality_pct, source_id)
select r.id, v.month::date, v.scheduled, v.operated, v.additional, v.diverted, v.cancelled, v.on_time, v.late, v.rel, v.punc, s.id
from v
join public.routes r on r.slug = v.route_slug
join sources s on s.url = v.url
on conflict (route_id, month) do update set
  scheduled = excluded.scheduled, operated = excluded.operated, additional = excluded.additional,
  diverted = excluded.diverted, cancelled = excluded.cancelled, on_time = excluded.on_time, late = excluded.late,
  reliability_pct = excluded.reliability_pct, punctuality_pct = excluded.punctuality_pct,
  source_id = excluded.source_id, ingested_at = now();
"""
    open("data/calmac_route_months.sql", "w").write(sql)
    months = sorted({r["month"] for r in rows})
    print(f"Wrote {len(rows)} route-months for {len({r['route_slug'] for r in rows})} routes, {months[0][:7]} to {months[-1][:7]}")


if __name__ == "__main__":
    main()
