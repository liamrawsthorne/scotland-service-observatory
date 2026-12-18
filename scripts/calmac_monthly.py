#!/usr/bin/env python3
"""Turn CalMac's monthly island performance packs into route-month rows.

CalMac publishes a PDF per island each month ("Island Performance Packs"). Each pack
has a "Summary of Scheduled, Operated, Cancelled, Late & Diverted Sailings" table per
route covering the last 12 months. This script downloads one month's packs, reads
those tables and writes:

  data/calmac_route_months.csv   one row per route and month
  data/calmac_route_months.sql   an upsert for public.route_monthly_performance

Needs pdftotext (poppler-utils). Usage:

  python3 scripts/calmac_monthly.py                  # latest month on the page
  python3 scripts/calmac_monthly.py "November 2026"  # a specific month
"""
import csv, html, json, os, re, subprocess, sys, tempfile, urllib.request

PAGE = "https://corporate.calmac.co.uk/en-gb/about-us/performance-reports/island-performance/"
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


def pack_links(month):
    """[(month heading, island label, absolute url)] from the island performance page."""
    page = get(PAGE).decode("utf-8")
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
            out.append((current, clean(label).replace(" monthly performance report", ""), BASE + href))
    months = [m for m, _, _ in out]
    if not months:
        sys.exit("No island packs found: the page layout may have changed.")
    month = month or months[0]
    return month, [(isl, url) for m, isl, url in out if m == month]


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
                rows.append(dict(route=m.group("route").strip(), route_slug=slug(m.group("route")),
                                 month=f"{year}-{mon:02d}-01", island=island, scheduled=sched, operated=op,
                                 additional=add, diverted=div, cancelled=canc, on_time=ontime, late=late,
                                 reliability_pct=float(v[4]), punctuality_pct=float(v[8]), source_url=source_url))
    return rows


def main():
    month, links = pack_links(sys.argv[1] if len(sys.argv) > 1 else None)
    print(f"{month}: {len(links)} island packs")
    rows, seen = [], set()
    with tempfile.TemporaryDirectory() as tmp:
        for island, url in links:
            pdf = os.path.join(tmp, "pack.pdf")
            open(pdf, "wb").write(get(url))
            text = subprocess.run(["pdftotext", "-layout", pdf, "-"], capture_output=True, text=True, check=True).stdout
            for r in parse(text, island, url):
                key = (r["route_slug"], r["month"])
                if key not in seen:  # routes serving two islands appear in both packs
                    seen.add(key)
                    rows.append(r)
            print(f"  {island}: parsed")
    os.makedirs("data", exist_ok=True)
    fields = list(rows[0].keys())
    with open("data/calmac_route_months.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(sorted(rows, key=lambda r: (r["route_slug"], r["month"])))
    q = lambda s: "'" + str(s).replace("'", "''") + "'"
    values = ",\n  ".join(
        f"({q(r['route_slug'])}, {q(r['month'])}, {r['scheduled']}, {r['operated']}, {r['additional']}, {r['diverted']}, "
        f"{r['cancelled']}, {r['on_time']}, {r['late']}, {r['reliability_pct']}, {r['punctuality_pct']}, {q(r['source_url'])})"
        for r in rows)
    sql = f"""-- Generated by scripts/calmac_monthly.py for {month}. Routes not yet in public.routes are skipped.
insert into public.data_sources (operator_id, title, url)
select o.id, 'CalMac island performance pack, ' || {q(month)}, u.url
from public.operators o, (select distinct url from (values
  {values}
) as v(route_slug, month, scheduled, operated, additional, diverted, cancelled, on_time, late, rel, punc, url)) u
where o.slug = 'calmac'
on conflict (url) do nothing;

insert into public.route_monthly_performance
  (route_id, month, scheduled, operated, additional, diverted, cancelled, on_time, late, reliability_pct, punctuality_pct, source_id)
select r.id, v.month::date, v.scheduled, v.operated, v.additional, v.diverted, v.cancelled, v.on_time, v.late, v.rel, v.punc, d.id
from (values
  {values}
) as v(route_slug, month, scheduled, operated, additional, diverted, cancelled, on_time, late, rel, punc, url)
join public.routes r on r.slug = v.route_slug
join public.data_sources d on d.url = v.url
on conflict (route_id, month) do update set
  scheduled = excluded.scheduled, operated = excluded.operated, additional = excluded.additional,
  diverted = excluded.diverted, cancelled = excluded.cancelled, on_time = excluded.on_time, late = excluded.late,
  reliability_pct = excluded.reliability_pct, punctuality_pct = excluded.punctuality_pct,
  source_id = excluded.source_id, ingested_at = now();
"""
    open("data/calmac_route_months.sql", "w").write(sql)
    print(f"Wrote {len(rows)} route-months to data/calmac_route_months.csv and .sql")


if __name__ == "__main__":
    main()
