// Chargers mode: ChargePlace Scotland's public chargers, from Chargewatch's import.
// Live map and lists of sites with problems, a site panel with each charger, and
// published monthly uptime by council area beside the share of time the live feed
// has shown chargers working.
(() => {
  "use strict";

  const O = window.Observatory;
  const { db, CFG, $, el, fmtPct, fmtInt, monthLabel, fmtWhen, relTime, cssVar, fetchRows, iconSvg } = O;

  const SITE = {
    down: { label: "Out of order", icon: "disrupted", order: 0 },
    mixed: { label: "Some not working", icon: "aware", order: 1 },
    dark: { label: "No signal", icon: "nosignal", order: 2 },
    working: { label: "All working", icon: "normal", order: 3 },
    silent: { label: "Gone quiet", icon: "quiet", order: 4 },
  };
  const CHARGER = {
    broken: { label: "Out of order", icon: "disrupted" },
    partial: { label: "A socket down", icon: "aware" },
    dark: { label: "No signal", icon: "nosignal" },
    working: { label: "Working", icon: "normal" },
    silent: { label: "Gone quiet", icon: "quiet" },
  };
  // OCPI socket statuses in plain words, grouped as Chargewatch groups them
  const SOCKET = {
    AVAILABLE: ["Free", "ok"], CHARGING: ["In use", "ok"], RESERVED: ["Reserved", "ok"], BLOCKED: ["Bay blocked", "ok"],
    INOPERATIVE: ["Out of order", "bad"], OUTOFORDER: ["Out of order", "bad"],
    UNKNOWN: ["No signal", "none"], PLANNED: ["Planned", "none"], REMOVED: ["Removed", "none"],
  };
  // Published uptime bins: 0 = 99.5% or more (no fill)
  const BINS = [
    { min: 99.5, label: "99.5%+" },
    { min: 99, label: "99–99.5" },
    { min: 98, label: "98–99" },
    { min: 96, label: "96–98" },
    { min: 94, label: "94–96" },
    { min: -1, label: "under 94" },
  ];
  const LABEL_BELOW = 98;
  const RAPID_KW = 50;
  const SEARCH_LIMIT = 80;

  const cs = {
    loaded: false,
    sites: [],
    snapshot: null,
    councils: [],
    network: [],
    councilMonths: [],
    selected: null,
    detail: null,
    rapid: false,
    quiet: false,
    query: "",
    period: "all",
  };

  const fmtShare = (v) => (v == null ? "–" : `${(Number(v) * 100).toFixed(1)}%`);
  const fmtDay = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: O.TZ });
  const fmtDate = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: O.TZ });
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const liveCount = (s) => s.charger_count - s.silent_count;

  // Hours of live data behind the "seen working" figures
  function trackedHours() {
    const n = cs.snapshot && cs.snapshot.tracked_hours;
    if (n != null) return Number(n);
    const c = cs.councils.find((x) => x.tracked_hours != null);
    return c ? Number(c.tracked_hours) : null;
  }

  function hoursText(h = trackedHours()) {
    if (h == null || Number.isNaN(h)) return "hours";
    if (h < 48) { const r = Math.max(1, Math.round(h)); return r === 1 ? "1 hour" : `${r} hours`; }
    return `${Math.round(h / 24)} days`;
  }

  // ---------- Data ----------

  async function loadLive() {
    const [sites, snap, councils] = await Promise.all([
      fetchRows(() => db.from("charge_site_map")
        .select("id,name,place,council,owner,max_kw,lat,lon,state,last_heard_at,charger_count,working_count,partial_count,broken_count,dark_count,silent_count")
        .order("id")),
      db.from("charging_network_snapshots").select("*").order("as_of", { ascending: false }).limit(1).maybeSingle(),
      db.from("council_charging").select("council_area_id,name,chargers,working_now,partial_now,broken_now,dark_now,silent,working_share,working_share_no_signal_counted,broken_share,dark_share,published_uptime,published_month,tracked_hours,period_from"),
    ]);
    for (const r of [sites, snap, councils]) if (r.error) throw r.error;
    cs.sites = sites.data;
    cs.snapshot = snap.data;
    cs.councils = councils.data;
  }

  async function loadMonths() {
    const [network, months] = await Promise.all([
      db.from("network_monthly_uptime").select("month,uptime_pct,chargers,copied").order("month"),
      fetchRows(() => db.from("council_monthly_uptime").select("council_area_id,month,uptime_pct,chargers").order("council_area_id").order("month")),
    ]);
    for (const r of [network, months]) if (r.error) throw r.error;
    cs.network = network.data;
    cs.councilMonths = months.data;
  }

  let loading = null;
  function load() {
    if (!loading) {
      loading = Promise.all([loadLive(), loadMonths()]).then(() => {
        cs.loaded = true;
        subscribe();
      });
    }
    return loading;
  }

  async function refresh() {
    try { await loadLive(); } catch (e) { return; }
    // A new month of published figures arrives about once a month
    const latest = cs.network.length ? cs.network[cs.network.length - 1].month : null;
    const councilLatest = cs.councils.reduce((a, c) => (c.published_month && c.published_month > a ? c.published_month : a), "");
    if (councilLatest && latest && councilLatest > latest) { try { await loadMonths(); } catch (e) { /* keep what we have */ } }
    if (cs.selected) {
      const { data } = await db.from("charge_site_map").select("chargers").eq("id", cs.selected).maybeSingle();
      if (data) cs.detail = data.chargers;
    }
    if (O.mode !== "chargers") return;
    drawMarkers();
    renderPanel();
    renderCouncilHeat();
    O.renderChecked();
  }

  function subscribe() {
    let t;
    db.channel("charger-changes")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "charge_site_changes" }, () => {
        // One import writes its changes in a burst: refresh once
        clearTimeout(t);
        t = setTimeout(refresh, 3000);
      })
      .subscribe();
    setInterval(refresh, 15 * 60 * 1000);
  }

  // ---------- Filters ----------

  function matches(s, q) {
    return `${s.name} ${s.place || ""} ${s.council || ""}`.toLowerCase().includes(q);
  }

  function visible(s) {
    if (s.id === cs.selected) return true;
    if (!cs.quiet && s.state === "silent") return false;
    if (cs.rapid && !(s.max_kw >= RAPID_KW)) return false;
    return true;
  }

  const byPlace = (a, b) => (a.council || "").localeCompare(b.council || "") || a.name.localeCompare(b.name);
  const bySeverity = (a, b) => SITE[a.state].order - SITE[b.state].order || a.name.localeCompare(b.name);

  // ---------- Map ----------

  let layer, renderer;
  const markers = new Map();

  function markerStyle(s, selected, dim) {
    const op = dim ? 0.28 : 1;
    let st;
    switch (s.state) {
      case "down":
        st = { radius: 6.5, color: cssVar("--st-casing"), weight: 2, fillColor: cssVar("--st-disrupted") }; break;
      case "mixed":
        st = { radius: 5.5, color: cssVar("--st-aware-casing"), weight: 1.5, fillColor: cssVar("--st-aware") }; break;
      case "dark":
        st = { radius: 4.5, color: cssVar("--st-nosignal"), weight: 2, fillColor: cssVar("--land") }; break;
      case "silent":
        st = { radius: 2.5, color: cssVar("--st-nosignal"), weight: 0, fillColor: cssVar("--st-nosignal"), fillOpacity: 0.55 * op }; break;
      default:
        st = { radius: 3.5, color: cssVar("--st-casing"), weight: 1, fillColor: cssVar("--st-normal") };
    }
    st = { fillOpacity: op, opacity: op, ...st };
    if (selected) st = { ...st, radius: st.radius + 3.5, color: cssVar("--accent"), weight: 3, opacity: 1, fillOpacity: 1 };
    return st;
  }

  // The middle 96% of sites in each direction: Shetland alone would zoom the map out a level
  function coreBounds(points) {
    if (points.length < 30) return points;
    const lats = points.map((p) => p[0]).sort((a, b) => a - b);
    const lons = points.map((p) => p[1]).sort((a, b) => a - b);
    const at = (arr, f) => arr[Math.round(f * (arr.length - 1))];
    return [[at(lats, 0.02), at(lons, 0.02)], [at(lats, 0.98), at(lons, 0.98)]];
  }

  function drawMarkers(fit = false) {
    if (!layer) {
      renderer = L.canvas({ padding: 0.3, tolerance: 6 });
      layer = L.layerGroup();
    }
    if (O.mode === "chargers" && !O.map.hasLayer(layer)) layer.addTo(O.map);
    layer.clearLayers();
    markers.clear();
    const q = cs.query.trim().toLowerCase();
    // Quiet sites underneath, problems on top
    const order = { silent: 0, working: 1, dark: 2, mixed: 3, down: 4 };
    const shown = cs.sites.filter(visible).sort((a, b) => order[a.state] - order[b.state]);
    for (const s of shown) {
      const selected = s.id === cs.selected;
      const searching = q.length > 1;
      const hit = searching && matches(s, q);
      const dim = !selected && (Boolean(cs.selected) || (searching && !hit));
      const style = markerStyle(s, selected, dim);
      // Search matches stand out, however small their usual marker
      if (hit && !selected) Object.assign(style, { radius: Math.max(style.radius, 4.5) + 1.5, color: cssVar("--accent"), weight: 2, opacity: 1 });
      const m = L.circleMarker([s.lat, s.lon], { renderer, ...style });
      m.bindTooltip(`${s.name}: ${SITE[s.state].label}`, { className: "route-tip", direction: "top", offset: [0, -6] });
      m.on("click", () => select(s.id));
      layer.addLayer(m);
      markers.set(s.id, m);
    }
    if (cs.selected && markers.has(cs.selected)) markers.get(cs.selected).bringToFront();
    if (fit) O.fitTo(coreBounds(shown.filter((s) => s.state !== "silent").map((s) => [s.lat, s.lon])), "chargers");
  }

  // ---------- Panel ----------

  function renderPanel() {
    if (cs.selected) {
      $("#sites-list").hidden = true;
      $("#site-detail").hidden = false;
      renderDetail(cs.sites.find((s) => s.id === cs.selected));
    } else {
      $("#site-detail").hidden = true;
      $("#sites-list").hidden = false;
      renderNow();
      renderGroups();
    }
  }

  function renderNow() {
    const n = cs.snapshot;
    const box = $("#charge-now");
    if (!n) {
      box.replaceChildren(el("p", { class: "muted", text: "Waiting for the first import from Chargewatch." }));
      return;
    }
    const parts = [
      { key: "working", label: "Fully working", value: n.working },
      { key: "partial", label: "A socket down", value: n.partial },
      { key: "broken", label: "Out of order", value: n.broken },
      { key: "dark", label: "No signal", value: n.dark },
    ];
    const latest = cs.network[cs.network.length - 1];
    box.replaceChildren(
      el("p", { class: "now-line" },
        el("strong", { text: `${fmtInt(n.working)} of ${fmtInt(n.chargers)}` }),
        " chargers that report a status are fully working."),
      el("div", { class: "stack", role: "img", "aria-label": parts.map((p) => `${p.label}: ${fmtInt(p.value)}`).join(", ") },
        parts.filter((p) => p.value > 0).map((p) => el("span", { class: `seg seg-${p.key}`, style: `flex-grow:${p.value}` }))),
      el("ul", { class: "stack-legend" }, parts.map((p) =>
        el("li", {}, el("span", { class: `sw seg-${p.key}`, "aria-hidden": "true" }), el("span", { text: p.label }),
          el("span", { class: "lg-value", text: fmtInt(p.value) })))),
      el("p", { class: "figure-note", text: `Another ${fmtInt(n.silent)} have said nothing for 30 days or more. Most have moved to another network as ChargePlace Scotland closes, so they're left out of every figure here.` }),
    );
    if (n.working_share != null && latest) {
      box.append(
        el("div", { class: "compare" },
          el("div", {},
            el("p", { class: "cmp-fig", text: fmtShare(n.working_share) }),
            el("p", { class: "cmp-label", text: `of socket time working in the live feed since ${fmtDay(n.period_from)}` })),
          el("div", {},
            el("p", { class: "cmp-fig", text: fmtPct(latest.uptime_pct) }),
            el("p", { class: "cmp-label", text: `uptime ChargePlace Scotland published for ${monthLabel(latest.month, { month: "long", year: "numeric" })}` }))),
        el("p", { class: "figure-note", text: `ChargePlace Scotland's uptime doesn't count a lost connection as a fault. Count the feed's no-signal time as working and you get ${fmtShare(n.regulations_share)}. The two periods differ, and there are ${hoursText()} of live data so far.` }),
      );
    }
  }

  function summary(s) {
    const live = liveCount(s);
    if (s.state === "silent") return s.last_heard_at ? `last heard ${fmtDate(s.last_heard_at)}` : "nothing heard";
    if (s.state === "working") return live === 1 ? "1 charger, working" : `all ${live} chargers working`;
    const parts = [];
    if (s.broken_count) parts.push([s.broken_count, "out of order"]);
    if (s.partial_count) parts.push([s.partial_count, "with a socket down"]);
    if (s.dark_count) parts.push([s.dark_count, "with no signal"]);
    if (parts.length === 1) return `${parts[0][0]} of ${live} ${parts[0][1]}`;
    return `${parts.map(([n, t]) => `${n} ${t}`).join(", ")}, of ${live}`;
  }

  function siteButton(s) {
    return el("li", {},
      el("button", {
        class: "route-button", type: "button", "data-site": s.id,
        "aria-label": `${s.name}, ${s.council || "unknown area"}. ${SITE[s.state].label}: ${summary(s)}.${s.max_kw ? ` Up to ${Math.round(s.max_kw)} kW.` : ""}`,
        onclick: () => select(s.id),
      },
      iconSvg(SITE[s.state].icon),
      el("span", {}, s.name, el("span", { class: "msg", text: `${s.council || "Unknown area"}: ${summary(s)}` })),
      el("span", { class: "rel", text: s.max_kw ? `${Math.round(s.max_kw)} kW` : "" })));
  }

  function renderGroups() {
    const wrap = $("#site-groups");
    wrap.replaceChildren();
    const shown = cs.sites.filter(visible);
    const q = cs.query.trim().toLowerCase();
    if (q.length > 1) {
      const hits = shown.filter((s) => matches(s, q)).sort(bySeverity);
      wrap.append(el("div", { class: "group" },
        el("h3", {}, "Matching sites", el("span", { class: "count", text: fmtInt(hits.length) })),
        hits.length
          ? el("ul", { class: "route-list" }, hits.slice(0, SEARCH_LIMIT).map(siteButton))
          : el("p", { class: "muted", text: `No sites match “${cs.query.trim()}”. Try a town, a street or a council area.` })));
      if (hits.length > SEARCH_LIMIT) wrap.append(el("p", { class: "muted small", text: `Showing the first ${SEARCH_LIMIT}. Type more of the name to narrow it down.` }));
      return;
    }
    const groups = [
      { state: "down", title: "Out of order", open: true },
      { state: "mixed", title: "Some not working" },
      { state: "dark", title: "No signal" },
      { state: "silent", title: "Gone quiet" },
    ];
    for (const g of groups) {
      const items = shown.filter((s) => s.state === g.state).sort(byPlace);
      if (!items.length) continue;
      const icon = iconSvg(SITE[g.state].icon);
      const list = el("ul", { class: "route-list" }, items.map(siteButton));
      if (g.open || items.length <= 8) {
        wrap.append(el("div", { class: "group" },
          el("h3", {}, icon, g.title, el("span", { class: "count", text: fmtInt(items.length) })), list));
      } else {
        wrap.append(el("div", { class: "group" },
          el("details", {},
            el("summary", {}, icon, g.title, el("span", { class: "count", text: `${fmtInt(items.length)} sites` }),
              el("span", { class: "chev", "aria-hidden": "true", text: "›" })),
            list)));
      }
    }
    const working = shown.filter((s) => s.state === "working").length;
    wrap.append(el("p", { class: "muted small" },
      `${fmtInt(working)} ${working === 1 ? "site" : "sites"} with every charger working ${working === 1 ? "is" : "are"} on the map. Sites are grouped by their worst charger and sorted by council area.`));
  }

  function chargerItem(c, pubMonth) {
    const st = CHARGER[c.state] || CHARGER.dark;
    const spec = [c.kw ? `${Math.round(c.kw)} kW` : null, ...(c.plugs || [])].filter(Boolean).join(", ");
    let since = null;
    if (c.state !== "working" && c.state !== "silent" && c.since) {
      since = c.known ? `${st.label} since ${fmtWhen(c.since)}` : `${st.label} since at least ${fmtWhen(c.since)}, when watching began`;
    }
    const sockets = (c.sockets || []).map((code) => {
      const [label, group] = SOCKET[code] || [code.toLowerCase(), "none"];
      return el("span", { class: `sock sock-${group}`, text: label });
    });
    return el("li", { class: `charger charger-${c.state}` },
      el("div", { class: "ch-head" },
        iconSvg(st.icon),
        el("strong", { text: st.label }),
        el("span", { class: "ch-ref", text: `No. ${c.ref}` })),
      spec ? el("p", { class: "ch-spec", text: spec }) : null,
      since ? el("p", { class: "ch-since", text: since }) : null,
      sockets.length ? el("p", { class: "sockets", "aria-label": `Sockets: ${(c.sockets || []).map((x) => (SOCKET[x] || [x])[0]).join(", ")}` }, sockets) : null,
      c.state === "silent" ? null : el("dl", { class: "ch-figs" },
        el("div", {}, el("dt", { text: "Seen working" }), el("dd", { text: fmtShare(c.rel) })),
        el("div", {}, el("dt", { text: pubMonth ? `Rated for ${pubMonth}` : "Published rating" }),
          el("dd", { text: c.pub == null ? "Not rated" : fmtPct(c.pub) }))),
      c.id ? el("a", { class: "external", href: `${CFG.chargewatchUrl}charger.html?id=${encodeURIComponent(c.id)}`, rel: "noopener", text: "Its history on Chargewatch" }) : null);
  }

  function renderDetail(s) {
    const box = $("#site-detail");
    box.replaceChildren();
    if (!s) return;
    const st = SITE[s.state];
    const live = liveCount(s);
    const chip = { down: "disrupted", mixed: "aware", dark: "nosignal", silent: "nosignal", working: "normal" }[s.state];
    const latest = cs.network[cs.network.length - 1];
    const pubMonth = latest ? monthLabel(latest.month, { month: "short", year: "numeric" }) : null;
    const meta = [
      s.council,
      s.owner ? `Owned by ${s.owner}` : null,
      s.max_kw ? `Fastest charger ${Math.round(s.max_kw)} kW` : null,
    ].filter(Boolean).join(". ");

    box.append(
      el("button", { class: "back", type: "button", onclick: clearSelection, text: "‹ All chargers" }),
      el("h2", { class: "detail-name", id: "site-title", tabindex: "-1", text: s.name }),
      s.place && s.place !== s.name ? el("p", { class: "places", text: s.place }) : null,
      meta ? el("p", { class: "site-meta", text: `${meta}.` }) : null,
      el("div", { class: `status-chip ${chip}` },
        iconSvg(st.icon),
        el("div", {},
          el("strong", { text: st.label }),
          el("span", { class: "since", text: s.state === "silent"
            ? `Its chargers have said nothing for 30 days or more${s.last_heard_at ? `, last heard ${fmtDate(s.last_heard_at)}` : ""}. It has probably moved to another network.`
            : `${s.working_count} of ${live} ${live === 1 ? "charger" : "chargers"} fully working. Status from ${cs.snapshot ? relTime(cs.snapshot.as_of) : "the latest import"}.` }))),
    );

    const section = el("div", { class: "reliability" },
      el("h3", { text: s.charger_count === 1 ? "The charger" : `The ${s.charger_count} chargers` }));
    if (cs.detail == null) {
      section.append(el("p", { class: "muted", text: "Loading chargers…" }));
    } else {
      section.append(
        el("p", { class: "figure-note", text: `Seen working is the share of the ${hoursText()} since watching began that it was working. The rating is ChargePlace Scotland's own reliability figure for ${pubMonth || "the latest month"}.` }),
        el("ul", { class: "chargers" }, cs.detail.map((c) => chargerItem(c, pubMonth))));
    }
    box.append(section);
    box.append(el("p", { class: "small muted" },
      "Plan a trip with the operator's app too: this shows what the open data feed says, not whether a bay is free when you arrive."));
    $("#site-title").focus({ preventScroll: true });
  }

  async function select(id, { zoom = true, scroll = true } = {}) {
    const s = cs.sites.find((x) => x.id === id);
    if (!s) return;
    cs.selected = id;
    cs.detail = null;
    history.replaceState(null, "", `#chargers/${encodeURIComponent(id)}`);
    drawMarkers();
    renderPanel();
    if (zoom) O.map.flyTo([s.lat, s.lon], Math.max(O.map.getZoom(), 11), { duration: reducedMotion() ? 0 : 0.6 });
    if (scroll && window.innerWidth <= 960) $("#sites").scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    const { data } = await db.from("charge_site_map").select("chargers").eq("id", id).maybeSingle();
    if (cs.selected !== id) return;
    cs.detail = data ? data.chargers : [];
    renderDetail(s);
  }

  function clearSelection() {
    const prev = cs.selected;
    cs.selected = null;
    cs.detail = null;
    history.replaceState(null, "", "#chargers");
    drawMarkers();
    renderPanel();
    const btn = prev && document.querySelector(`[data-site="${CSS.escape(prev)}"]`);
    if (btn) {
      const details = btn.closest("details");
      if (details) details.open = true;
      btn.focus();
    }
  }

  // ---------- Council heatmap ----------

  function addMonths(iso, n) {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + n, 1);
    return d.toISOString().slice(0, 10);
  }

  function monthRange(first, last) {
    const out = [];
    for (let m = first; m <= last; m = addMonths(m, 1)) out.push(m);
    return out;
  }

  const binFor = (pct) => (pct == null ? null : BINS.findIndex((b) => pct >= b.min));

  function cell(name, v, copied) {
    const long = monthLabel(v.month, { month: "long", year: "numeric" });
    return {
      bin: binFor(v.uptime_pct),
      cls: copied ? "copied" : null,
      text: v.uptime_pct < LABEL_BELOW ? Math.floor(v.uptime_pct) : "",
      value: `${fmtPct(v.uptime_pct)}${copied ? " (repeat)" : ""}`,
      tip: `${name}, ${long}: ${Number(v.uptime_pct).toFixed(2)}% uptime published across ${fmtInt(v.chargers)} chargers.${copied ? " Exactly the same as the month before." : ""}`,
    };
  }

  function renderCouncilHeat() {
    if (!cs.network.length) return;
    const first = cs.network[0].month;
    const last = cs.network[cs.network.length - 1].month;
    const all = monthRange(first, last);
    const months = cs.period === "all" ? all : all.slice(-12);
    const n = cs.snapshot || {};

    const scot = { name: "All of Scotland", cls: "total-row", spacer: true, cells: new Map(),
      published: cs.network[cs.network.length - 1].uptime_pct, seen: n.working_share, dark: n.dark_share,
      title: n.chargers ? `${fmtInt(n.working)} of ${fmtInt(n.chargers)} chargers fully working now` : null };
    for (const v of cs.network) if (months.includes(v.month)) scot.cells.set(v.month, cell(scot.name, v, v.copied));

    // Months where most areas repeat the month before (Chargewatch's flag)
    const copiedMonths = new Set(cs.network.filter((v) => v.copied).map((v) => v.month));
    const byCouncil = new Map();
    for (const v of cs.councilMonths) {
      if (!byCouncil.has(v.council_area_id)) byCouncil.set(v.council_area_id, new Map());
      byCouncil.get(v.council_area_id).set(v.month, v);
    }
    const rows = cs.councils
      .filter((c) => byCouncil.has(c.council_area_id))
      .map((c) => {
        const vals = byCouncil.get(c.council_area_id);
        const cells = new Map();
        for (const m of months) {
          const v = vals.get(m);
          if (!v) continue;
          const prev = vals.get(addMonths(m, -1));
          const copied = copiedMonths.has(m) && prev && Number(prev.uptime_pct) === Number(v.uptime_pct);
          cells.set(m, cell(c.name, v, copied));
        }
        const latestV = vals.get(last);
        const reporting = c.chargers > 0 && c.working_share != null;
        return {
          name: c.name, cells,
          published: latestV ? latestV.uptime_pct : null,
          seen: reporting ? c.working_share : null,
          dark: reporting ? c.dark_share : null,
          title: reporting ? `${fmtInt(c.working_now)} of ${fmtInt(c.chargers)} chargers fully working now` : "No chargers reporting to ChargePlace Scotland now",
        };
      })
      .sort((a, b) => (a.seen == null) - (b.seen == null) || (a.seen ?? 0) - (b.seen ?? 0) || a.name.localeCompare(b.name));

    const lastShort = monthLabel(last, { month: "short", year: "numeric" });
    const from = n.period_from || (cs.councils.find((c) => c.period_from) || {}).period_from;
    const since = from ? fmtDay(from) : "watching began";
    const extras = [
      { head: `Published, ${lastShort}`, width: "6rem", cls: "hm-total hm-plain", title: `ChargePlace Scotland's published uptime for ${monthLabel(last, { month: "long", year: "numeric" })}`,
        cell: (r) => ({ text: r.published == null ? "–" : fmtPct(r.published) }) },
      { head: "Seen working", width: "5.6rem", cls: "hm-total hm-strong", title: `Share of socket time working in the live feed since ${since}`,
        cell: (r) => ({ text: fmtShare(r.seen), title: r.title }) },
      { head: "No signal", width: "5rem", cls: "hm-change", title: `Share of socket time with no signal since ${since}`,
        cell: (r) => ({ text: fmtShare(r.dark) }) },
    ];
    O.heatGrid({
      grid: $("#ch-heatmap"), table: $("#ch-heat-table"), months, compact: cs.period === "all",
      rows: [scot, ...rows], extras, gapLabel: "no summary published",
      caption: "ChargePlace Scotland's published uptime by council area and month, with the share of time seen working in the live feed",
      rowHeader: "Council area", minWidth: cs.period === "all" ? "74rem" : "",
    });

    // Notes: periods, repeats, gaps and the change of format
    const gaps = all.filter((m) => !cs.network.some((v) => v.month === m)).map((m) => monthLabel(m, { month: "long", year: "numeric" }));
    const notes = [
      `The published figures are ChargePlace Scotland's for ${monthLabel(last, { month: "long", year: "numeric" })}. Seen working covers the ${hoursText()} since Chargewatch started watching on ${since}, so the two don't cover the same period.`,
    ];
    if (copiedMonths.size) {
      const names = [...copiedMonths].map((m) => monthLabel(m, { month: "long", year: "numeric" }));
      notes.push(`In ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}, most areas' figures repeat the month before exactly: those repeats are hatched.`);
    }
    if (gaps.length) notes.push(`No summary was published for ${gaps.join(" or ")}.`);
    const jan25 = cs.network.find((v) => v.month === "2025-01-01");
    const dec24 = cs.network.find((v) => v.month === "2024-12-01");
    if (jan25 && dec24) notes.push(`From January 2025 the summaries came in a new format, and Scotland's published uptime rose from ${fmtPct(dec24.uptime_pct)} to ${fmtPct(jan25.uptime_pct)} in one month.`);
    $("#ch-heat-note").textContent = notes.join(" ");
  }

  function setPeriod(period) {
    cs.period = period;
    document.querySelectorAll("[data-cperiod]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cperiod === period)));
    renderCouncilHeat();
  }

  // ---------- Controls ----------

  function toggle(btn, key) {
    cs[key] = !cs[key];
    btn.setAttribute("aria-pressed", String(cs[key]));
    drawMarkers();
    renderGroups();
  }

  let searchT;
  function onSearch(e) {
    clearTimeout(searchT);
    searchT = setTimeout(() => {
      cs.query = e.target.value;
      renderGroups();
      drawMarkers();
      const q = cs.query.trim().toLowerCase();
      if (q.length > 2) {
        const hits = cs.sites.filter((s) => visible(s) && s.state !== "silent" && matches(s, q));
        if (hits.length && hits.length <= 150) {
          if (hits.length === 1) O.map.flyTo([hits[0].lat, hits[0].lon], 11, { duration: reducedMotion() ? 0 : 0.6 });
          else O.fitTo(hits.map((s) => [s.lat, s.lon]), "chargers");
        }
      }
    }, 180);
  }

  // ---------- Mode ----------

  function renderChecked() {
    if (!cs.loaded) return O.setChecked("Loading charger status…");
    const n = cs.snapshot;
    if (!n) return O.setChecked("Waiting for the first charger import");
    const age = (Date.now() - new Date(n.as_of).getTime()) / 60000;
    if (n.feed_outage) return O.setChecked(`ChargePlace Scotland's feed is down. Showing the last status, from ${relTime(n.as_of)}`, true);
    if (age > 45) return O.setChecked(`Charger status may be out of date: last updated ${relTime(n.as_of)}`, true);
    O.setChecked(`Charger status from ${relTime(n.as_of)}`);
  }

  let wired = false;
  function wire() {
    if (wired) return;
    wired = true;
    O.renderHeatKey($("#ch-heat-key"), BINS, "Published uptime:", [{ cls: "hatch", label: "Repeated figure" }]);
    $("#f-rapid").addEventListener("click", (e) => toggle(e.currentTarget, "rapid"));
    $("#f-quiet").addEventListener("click", (e) => toggle(e.currentTarget, "quiet"));
    $("#site-search").addEventListener("input", onSearch);
    document.querySelectorAll("[data-cperiod]").forEach((b) => b.addEventListener("click", () => setPeriod(b.dataset.cperiod)));
  }

  O.register("chargers", {
    docTitle: "Scotland charger reliability: live status and published uptime",
    panel: "#sites",
    async enter(sub) {
      wire();
      renderChecked();
      if (layer) layer.addTo(O.map);
      try {
        await load();
      } catch (err) {
        console.error(err);
        loading = null;
        if (O.mode !== "chargers") return;
        O.setChecked("Couldn't load the charger data. Check your connection and reload the page.", true);
        $("#site-groups").replaceChildren(el("p", { class: "muted", text: "Chargers couldn't be loaded." }));
        return;
      }
      if (O.mode !== "chargers") return;
      renderChecked();
      renderCouncilHeat();
      if (sub && cs.sites.some((s) => s.id === sub)) {
        drawMarkers(true);
        select(sub, { scroll: false });
      } else {
        cs.selected = null;
        drawMarkers(true);
        renderPanel();
      }
    },
    leave() {
      if (layer) O.map.removeLayer(layer);
      O.hideTip();
    },
    onSub(sub) {
      if (!cs.loaded) return;
      if (sub && sub !== cs.selected) select(sub);
      else if (!sub && cs.selected) clearSelection();
    },
    renderChecked,
    onTheme() { if (cs.loaded) drawMarkers(); },
    onEscape() { if (cs.selected) clearSelection(); },
  });
})();
