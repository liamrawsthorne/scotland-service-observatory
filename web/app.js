// Scotland Service Observatory: ferries (CalMac live status and island reliability)
// and chargers (chargers.js). This file holds the shared pieces (map, heatmap,
// tooltip, theme, mode switch) and the ferry mode.
// Reads public views from Supabase with the publishable key; never writes.
(() => {
  "use strict";

  const CFG = window.OBSERVATORY_CONFIG;
  const db = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
    auth: { persistSession: false },
  });

  const TZ = "Europe/London";
  const STATUS = {
    disrupted: { label: "Disruptions", order: 0, cls: "disrupted" },
    cancelled: { label: "Cancelled", order: 0, cls: "disrupted" },
    be_aware: { label: "Be aware", order: 1, cls: "aware" },
    normal: { label: "Normal service", order: 2, cls: "normal" },
    unknown: { label: "Status unknown", order: 3, cls: "normal" },
  };
  // Reliability bins for the heatmap: 0 = almost every sailing ran (no fill)
  const BINS = [
    { min: 98, label: "98%+" },
    { min: 95, label: "95–98" },
    { min: 90, label: "90–95" },
    { min: 80, label: "80–90" },
    { min: 70, label: "70–80" },
    { min: -1, label: "under 70" },
  ];
  const LABEL_BELOW = 90; // print the figure only in cells below this

  const state = {
    routes: [],
    placeMonths: [],
    monthly: [],
    links: [],
    lastRun: null,
    selected: null,
    heatPeriod: "12",
    layers: new Map(),
  };

  const $ = (sel) => document.querySelector(sel);
  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) if (c != null) node.append(c);
    return node;
  };

  const fmtPct = (v) => (v == null ? "–" : `${Number(v).toFixed(1)}%`);
  const fmtInt = (v) => Number(v).toLocaleString("en-GB");
  const monthLabel = (iso, opts = { month: "short" }) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
  const fmtWhen = (iso) =>
    new Date(iso).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short", timeZone: TZ });

  function relTime(iso) {
    const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 1) return "just now";
    if (mins === 1) return "1 minute ago";
    if (mins < 60) return `${mins} minutes ago`;
    const h = Math.round(mins / 60);
    return h === 1 ? "1 hour ago" : `${h} hours ago`;
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function isDark() {
    const t = document.documentElement.dataset.theme;
    if (t) return t === "dark";
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  const ICONS = {
    normal: '<svg class="icon icon-normal" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6.3 10.3l2.4 2.4 5-5.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    aware: '<svg class="icon icon-aware" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.2l8.3 15H1.7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M10 8v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="10" cy="14.6" r="1.1" fill="currentColor"/></svg>',
    disrupted: '<svg class="icon icon-disrupted" viewBox="0 0 20 20" aria-hidden="true"><rect x="2" y="2" width="16" height="16" rx="3" fill="currentColor"/><path d="M6.5 6.5l7 7M13.5 6.5l-7 7" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>',
  };
  ICONS.nosignal = '<svg class="icon icon-nosignal" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3.2 2.6"/></svg>';
  ICONS.quiet = '<svg class="icon icon-quiet" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="4" fill="currentColor"/></svg>';
  const iconSvg = (cls) => {
    const span = document.createElement("span");
    span.innerHTML = ICONS[cls] || ICONS.normal;
    return span.firstChild;
  };
  const iconFor = (status) => iconSvg((STATUS[status] || STATUS.unknown).cls);

  // ---------- Data ----------

  // PostgREST returns at most 1,000 rows per request, so page through bigger tables
  async function fetchRows(build) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await build().range(from, from + 999);
      if (error) return { data: null, error };
      out.push(...data);
      if (data.length < 1000) return { data: out, error: null };
    }
  }

  async function fetchAll() {
    const [routes, placeMonths, monthly, links, run] = await Promise.all([
      db.from("route_map").select("*"),
      fetchRows(() => db.from("place_monthly_reliability").select("place_id,name,month,routes,scheduled,cancelled,reliability_pct").order("place_id").order("month")),
      fetchRows(() => db.from("route_monthly_performance").select("route_id,month,scheduled,operated,additional,cancelled,reliability_pct").order("route_id").order("month")),
      db.from("route_reporting_links").select("live_route_id,performance_route_id"),
      db.from("collector_runs").select("started_at,ok").eq("source", "calmac").eq("ok", true)
        .order("started_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    for (const r of [routes, placeMonths, monthly, links]) if (r.error) throw r.error;
    state.routes = routes.data;
    state.placeMonths = placeMonths.data;
    state.monthly = monthly.data;
    state.links = links.data;
    state.lastRun = run.data ? run.data.started_at : null;
  }

  async function refreshLive(changedRouteIds = []) {
    const [routes, run] = await Promise.all([
      db.from("route_map").select("*"),
      db.from("collector_runs").select("started_at,ok").eq("source", "calmac").eq("ok", true)
        .order("started_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (routes.error) return;
    state.routes = routes.data;
    if (run.data) state.lastRun = run.data.started_at;
    if (currentMode !== "ferries") return;
    drawRoutes();
    renderPanel(changedRouteIds);
    renderChecked();
  }

  // Monthly reliability for a live route, combining the routes CalMac reports it under
  function routeMonths(routeId) {
    const perfIds = state.links.filter((l) => l.live_route_id === routeId).map((l) => l.performance_route_id);
    const byMonth = new Map();
    for (const m of state.monthly) {
      if (!perfIds.includes(m.route_id)) continue;
      const cur = byMonth.get(m.month) || { month: m.month, ran: 0, scheduled: 0, cancelled: 0 };
      cur.ran += m.operated - m.additional;
      cur.scheduled += m.scheduled;
      cur.cancelled += m.cancelled;
      byMonth.set(m.month, cur);
    }
    return [...byMonth.values()]
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((m) => ({ ...m, pct: m.scheduled ? (100 * m.ran) / m.scheduled : null }));
  }

  // ---------- Header ----------

  // The status line under the masthead belongs to whichever mode is showing
  function renderChecked() {
    const mode = MODES[currentMode];
    if (mode && mode.renderChecked) mode.renderChecked();
  }

  function setChecked(text, stale = false) {
    const node = $("#checked");
    node.classList.toggle("stale", stale);
    node.textContent = text;
  }

  function renderFerryChecked() {
    if (!state.loaded) return setChecked("Loading the latest status…");
    if (!state.lastRun) return setChecked("Waiting for the first status check");
    const ageMin = (Date.now() - new Date(state.lastRun).getTime()) / 60000;
    setChecked(ageMin > 20
      ? `Status may be out of date: last checked ${relTime(state.lastRun)}`
      : `Status checked ${relTime(state.lastRun)}`, ageMin > 20);
  }

  // ---------- Map ----------

  let map, tiles, routeLayer;

  // OpenStreetMap's standard tiles, toned down in CSS so routes carry the colour
  const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

  function initMap() {
    map = L.map("map", { fadeAnimation: false, zoomControl: true, scrollWheelZoom: true, minZoom: 6, maxZoom: 12, attributionControl: true });
    map.attributionControl.setPrefix(false);
    tiles = L.tileLayer(TILE_URL, {
      maxZoom: 12,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    routeLayer = L.layerGroup();
  }

  // Fit the map to points, keeping them clear of the key in the bottom corner
  function fitTo(bounds, mode) {
    if (!bounds.length) return;
    const pad = window.innerWidth <= 600 ? 6 : 24;
    const key = document.querySelector(`.map-key[data-for="${mode}"]`);
    const keyH = key ? key.offsetHeight + 12 : pad;
    map.fitBounds(bounds, { paddingTopLeft: [pad, pad], paddingBottomRight: [pad, Math.max(pad, keyH)] });
  }

  function styleFor(route, selected) {
    const s = route.status || "unknown";
    const dim = state.selected && !selected;
    const base = { lineCap: "round", lineJoin: "round", opacity: dim ? 0.35 : 1 };
    if (s === "disrupted" || s === "cancelled") {
      return {
        casing: { ...base, color: cssVar("--st-casing"), weight: selected ? 10 : 7 },
        line: { ...base, color: cssVar("--st-disrupted"), weight: selected ? 6 : 4, dashArray: "9 7" },
      };
    }
    if (s === "be_aware") {
      return {
        casing: { ...base, color: cssVar("--st-aware-casing"), weight: selected ? 9 : 6 },
        line: { ...base, color: cssVar("--st-aware"), weight: selected ? 6 : 3.5 },
      };
    }
    return {
      casing: { ...base, color: cssVar("--st-casing"), weight: selected ? 8 : 0, opacity: selected ? 0.9 : 0 },
      line: { ...base, color: selected ? cssVar("--accent") : cssVar("--st-normal"), weight: selected ? 4.5 : 2 },
    };
  }

  function drawRoutes(fit = false) {
    routeLayer.clearLayers();
    state.layers.clear();
    // Normal routes first, problems on top
    const ordered = [...state.routes].sort(
      (a, b) => (STATUS[b.status] || STATUS.unknown).order - (STATUS[a.status] || STATUS.unknown).order,
    );
    const bounds = [];
    for (const r of ordered) {
      if (!r.geometry) continue;
      const latlngs = r.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
      bounds.push(...latlngs);
      const selected = state.selected === r.route_id;
      const st = styleFor(r, selected);
      const casing = L.polyline(latlngs, { ...st.casing, interactive: false });
      const line = L.polyline(latlngs, { ...st.line });
      // Wide invisible line makes thin routes easy to tap
      const hit = L.polyline(latlngs, { color: "#000", opacity: 0, weight: 18 });
      const label = `${r.name}: ${(STATUS[r.status] || STATUS.unknown).label}`;
      hit.bindTooltip(label, { className: "route-tip", sticky: true, direction: "top", offset: [0, -6] });
      hit.on("click", () => selectRoute(r.route_id));
      routeLayer.addLayer(casing);
      routeLayer.addLayer(line);
      routeLayer.addLayer(hit);
      state.layers.set(r.route_id, { casing, line, latlngs });
    }
    if (fit) fitTo(bounds, "ferries");
  }

  function zoomToRoute(routeId) {
    const layer = state.layers.get(routeId);
    if (!layer) return;
    map.flyToBounds(layer.latlngs, { padding: [60, 60], maxZoom: 10, duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 0.6 });
  }

  // ---------- Panel ----------

  function selectRoute(routeId) {
    state.selected = routeId;
    drawRoutes();
    renderPanel();
    zoomToRoute(routeId);
    if (window.innerWidth <= 960) $("#routes").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function clearSelection() {
    const prev = state.selected;
    state.selected = null;
    drawRoutes(true);
    renderPanel();
    const btn = prev && document.querySelector(`[data-route="${prev}"]`);
    if (btn) btn.focus();
  }

  function renderPanel(flashIds = []) {
    if (state.selected) {
      $("#panel-list").hidden = true;
      $("#panel-detail").hidden = false;
      renderDetail(state.routes.find((r) => r.route_id === state.selected));
    } else {
      $("#panel-detail").hidden = true;
      $("#panel-list").hidden = false;
      renderGroups(flashIds);
    }
  }

  function routeButton(r, flash) {
    const msg = r.message ? el("span", { class: "msg", text: r.message }) : null;
    return el("li", {},
      el("button", {
        class: `route-button${flash ? " flash" : ""}`,
        type: "button",
        "data-route": r.route_id,
        "aria-label": `${r.name}. ${(STATUS[r.status] || STATUS.unknown).label}.${r.reliability_pct != null ? ` ${fmtPct(r.reliability_pct)} of sailings ran in the last year.` : ""}`,
        onclick: () => selectRoute(r.route_id),
      },
      iconFor(r.status),
      el("span", {}, r.name, msg),
      el("span", { class: "rel", text: r.reliability_pct != null ? fmtPct(r.reliability_pct) : "" })),
    );
  }

  function renderGroups(flashIds) {
    const groups = [
      { key: "disrupted", title: "Disruptions", match: (s) => s === "disrupted" || s === "cancelled" },
      { key: "be_aware", title: "Be aware", match: (s) => s === "be_aware" },
      { key: "normal", title: "Normal service", match: (s) => s === "normal" || s === "unknown" || !s, collapsible: true },
    ];
    const wrap = $("#route-groups");
    wrap.replaceChildren();
    for (const g of groups) {
      const items = state.routes.filter((r) => g.match(r.status)).sort((a, b) => a.name.localeCompare(b.name));
      if (!items.length) continue;
      const list = el("ul", { class: "route-list" }, items.map((r) => routeButton(r, flashIds.includes(r.route_id))));
      const icon = iconFor(g.key === "disrupted" ? "disrupted" : g.key);
      if (g.collapsible) {
        const open = items.length <= 6 || flashIds.some((id) => items.some((r) => r.route_id === id));
        wrap.append(el("div", { class: "group" },
          el("details", { open },
            el("summary", {}, icon, g.title, el("span", { class: "count", text: `${items.length} routes` }),
              el("span", { class: "chev", "aria-hidden": "true", text: "›" })),
            list)));
      } else {
        wrap.append(el("div", { class: "group" },
          el("h3", {}, icon, g.title, el("span", { class: "count", text: `${items.length}` })), list));
      }
    }
    const note = el("p", { class: "muted", style: "font-size:0.85rem;margin:0.5rem 0 0" },
      "Figures beside each route are the share of scheduled sailings that ran over the last 12 published months.");
    wrap.append(note);
  }

  function renderDetail(r) {
    const box = $("#panel-detail");
    box.replaceChildren();
    if (!r) return;
    const st = STATUS[r.status] || STATUS.unknown;
    const active = (r.notices || []).filter((n) => n.level && n.level !== "NONE");
    const levelLabel = (lvl) => (lvl === "DISRUPTIONS" ? "Disruptions" : lvl === "BE_AWARE" ? "Be aware" : lvl);

    box.append(
      el("button", { class: "back", type: "button", onclick: clearSelection, text: "‹ All routes" }),
      el("h2", { class: "detail-name", id: "detail-title", tabindex: "-1", text: r.name }),
      r.places && r.places.length ? el("p", { class: "places", text: r.places.join(", ") }) : null,
      el("div", { class: `status-chip ${st.cls}` },
        iconFor(r.status),
        el("div", {},
          el("strong", { text: st.label }),
          r.status_since ? el("span", { class: "since", text: `Recorded since ${fmtWhen(r.status_since)}` }) : null)),
    );

    if (active.length) {
      box.append(el("ul", { class: "notices" }, active.map((n) =>
        el("li", {},
          el("span", { class: "notice-level", text: levelLabel(n.level) }),
          n.title || "Notice",
          n.reason ? el("span", { class: "notice-reason", text: n.reason }) : null))));
    } else if (r.status === "normal") {
      box.append(el("p", { class: "muted", style: "margin:0 0 0.6rem;font-size:0.93rem" }, "No sailing notices at the moment."));
    }
    box.append(el("a", { class: "external", href: CFG.calmacStatusPage, rel: "noopener", text: "Full notice details on CalMac's status page" }));

    const rel = el("div", { class: "reliability" }, el("h3", { text: "The last 12 months" }));
    if (r.reliability_pct != null) {
      const months = routeMonths(r.route_id);
      const range = `${monthLabel(r.period_start, { month: "short", year: "numeric" })} to ${monthLabel(r.period_end, { month: "short", year: "numeric" })}`;
      // Same 12 months a year earlier, when CalMac published all of them
      const lastIdx = months.findIndex((m) => m.month === r.period_end);
      const prev = lastIdx >= 23 ? months.slice(lastIdx - 23, lastIdx - 11) : [];
      let yearBefore = null;
      if (prev.length === 12) {
        const ran = prev.reduce((a, m) => a + m.ran, 0), sched = prev.reduce((a, m) => a + m.scheduled, 0);
        yearBefore = sched ? (100 * ran) / sched : null;
      }
      rel.append(
        el("p", { class: "big-figure", text: fmtPct(r.reliability_pct) }),
        el("p", { class: "figure-note", text: `of ${fmtInt(r.scheduled)} scheduled sailings ran, ${range}. ${fmtInt(r.cancelled)} were cancelled; ${fmtPct(r.punctuality_pct)} of those that ran left on time.` }),
        yearBefore != null
          ? el("p", { class: "figure-note year-before", text: `The 12 months before: ${fmtPct(yearBefore)} (${fmtChange(r.reliability_pct - yearBefore)} points since).` })
          : null,
        el("h4", { class: "chart-title", text: `Every month since ${monthLabel(months[0].month, { month: "short", year: "numeric" })}` }),
        barChart(months, r.period_start),
        (() => {
          const low = months.reduce((a, b) => (b.pct != null && (a == null || b.pct < a.pct) ? b : a), null);
          return low ? el("p", { class: "figure-note", text: `Lowest month: ${monthLabel(low.month, { month: "long", year: "numeric" })}, when ${fmtPct(low.pct)} of sailings ran.` }) : null;
        })(),
      );
      if (r.reported_as && r.reported_as.length) {
        rel.append(el("p", { class: "reported-as", text: `CalMac reports this route as part of ${r.reported_as.join(" and ")}, so these figures cover ${r.reported_as.length > 1 ? "those routes" : "that route"}.` }));
      }
    } else {
      rel.append(el("p", { class: "figure-note", text: "CalMac doesn't publish monthly figures for this route." }));
    }
    box.append(rel);
    $("#detail-title").focus({ preventScroll: true });
  }

  // Monthly reliability as columns from a zero baseline. One series, no legend.
  function barChart(months, windowStart) {
    const W = 340, H = 160, padL = 38, padR = 6, padT = 26, padB = 22;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("class", "bars");
    svg.setAttribute("role", "img");
    const worst = months.reduce((a, b) => (b.pct != null && (a == null || b.pct < a.pct) ? b : a), null);
    svg.setAttribute("aria-label", `Monthly reliability. Lowest: ${worst ? `${monthLabel(worst.month, { month: "long", year: "numeric" })}, ${fmtPct(worst.pct)}` : "none"}.`);
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const y = (v) => padT + plotH - (v / 100) * plotH;
    const mk = (tag, attrs) => {
      const n = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };
    for (const t of [0, 50, 100]) {
      svg.append(mk("line", { x1: padL, x2: W - padR, y1: y(t), y2: y(t), class: t === 0 ? "baseline" : "gridline" }));
      const lab = mk("text", { x: padL - 5, y: y(t) + 3.5, "text-anchor": "end" });
      lab.textContent = `${t}%`;
      svg.append(lab);
    }
    const n = months.length || 1;
    const slot = plotW / n;
    const bw = Math.max(2, slot - (n > 18 ? 2 : 4));
    // Shade the 12 months the headline figure covers
    const w0 = months.findIndex((m) => m.month === windowStart);
    if (w0 > 0) {
      svg.append(mk("rect", { x: padL + w0 * slot, y: padT - 12, width: (n - w0) * slot, height: plotH + 12, class: "window" }));
      const wl = mk("text", { x: padL + w0 * slot + 3, y: padT - 3, class: "window-label" });
      wl.textContent = "Last 12 months";
      svg.append(wl);
    }
    months.forEach((m, i) => {
      const x = padL + i * slot + (slot - bw) / 2;
      const v = m.pct ?? 0;
      const top = y(v);
      const h = Math.max(0, y(0) - top);
      const r = Math.min(4, bw / 2, h);
      // Rounded top, square foot on the baseline
      const d = h > 0
        ? `M${x},${y(0)} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${y(0)} Z`
        : "";
      const bar = mk("path", { d, class: "bar" });
      const hit = mk("rect", { x: padL + i * slot, y: padT, width: slot, height: plotH, class: "bar-hit", tabindex: "0" });
      const tip = `${monthLabel(m.month, { month: "long", year: "numeric" })}: ${fmtPct(m.pct)} ran (${fmtInt(m.cancelled)} of ${fmtInt(m.scheduled)} cancelled)`;
      hit.setAttribute("aria-label", tip);
      const show = (ev) => { bar.classList.add("hover"); showTip(ev, tip); };
      const hide = () => { bar.classList.remove("hover"); hideTip(); };
      hit.addEventListener("pointermove", show);
      hit.addEventListener("pointerleave", hide);
      hit.addEventListener("focus", show);
      hit.addEventListener("blur", hide);
      svg.append(bar, hit);
      // Label years at January (or the first month), and the first and last months when there are few
      const isJan = monthLabel(m.month) === "Jan";
      const firstJan = months.findIndex((x) => monthLabel(x.month) === "Jan");
      const label = n > 18
        ? (isJan || (i === 0 && (firstJan < 0 || firstJan > 4))) ? monthLabel(m.month, { year: "numeric" }) : ""
        : (i === 0 || i === n - 1 || (isJan && i > 1 && i < n - 2)) ? monthLabel(m.month, { month: "short", year: "2-digit" }).replace(" ", " ’") : "";
      if (label) {
        const t = mk("text", { x: n > 18 ? x : x + bw / 2, y: H - 6, "text-anchor": n > 18 ? "start" : "middle" });
        t.textContent = label;
        svg.append(t);
      }
      if (worst && m === worst && n <= 18) {
        // Keep the label inside the plot at either edge
        const cx = x + bw / 2;
        const anchor = cx < padL + 14 ? "start" : cx > W - padR - 14 ? "end" : "middle";
        const t = mk("text", { x: anchor === "start" ? x : anchor === "end" ? x + bw : cx, y: top - 4, "text-anchor": anchor, class: "bar-label" });
        t.textContent = `${Math.round(m.pct)}%`;
        svg.append(t);
      }
    });
    return svg;
  }

  // ---------- Heatmap ----------

  function binFor(pct) {
    if (pct == null) return null;
    return BINS.findIndex((b) => pct >= b.min);
  }

  // Months to show: the last 12 published, or everything
  function heatMonths() {
    const all = [...new Set(state.placeMonths.map((p) => p.month))].sort();
    return state.heatPeriod === "all" ? all : all.slice(-12);
  }

  function weighted(cells) {
    let scheduled = 0, ran = 0, months = 0;
    for (const c of cells) {
      if (!c) continue;
      scheduled += c.scheduled;
      ran += (c.reliability_pct / 100) * c.scheduled;
      months += 1;
    }
    return { pct: scheduled ? (100 * ran) / scheduled : null, months };
  }

  function heatRows() {
    const months = heatMonths();
    const all = [...new Set(state.placeMonths.map((p) => p.month))].sort();
    const prev = all.slice(-24, -12); // the 12 months before the last 12
    const byPlace = new Map();
    for (const p of state.placeMonths) {
      const row = byPlace.get(p.place_id) || { name: p.name, cells: new Map() };
      row.cells.set(p.month, p);
      byPlace.set(p.place_id, row);
    }
    const rows = [...byPlace.values()]
      .map((r) => {
        const cur = weighted(months.map((m) => r.cells.get(m)));
        const before = weighted(prev.map((m) => r.cells.get(m)));
        const last12 = weighted(all.slice(-12).map((m) => r.cells.get(m)));
        // Compare like with like: only when both years are complete
        const change = last12.months === 12 && before.months === 12 ? last12.pct - before.pct : null;
        return { ...r, total: cur.pct, covered: cur.months, change };
      })
      .filter((r) => r.covered > 0);
    rows.sort((a, b) => a.total - b.total);
    return { months, rows };
  }

  const fmtChange = (v) => (v == null ? "–" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}`);

  // A key of colour bins, plus any extra marks (such as hatching)
  function renderHeatKey(box, bins, label, extras = []) {
    box.replaceChildren(el("span", { text: label }));
    bins.forEach((b, i) => {
      box.append(el("figure", {},
        el("span", { class: `swatch${i === 0 ? " none" : ""}`, style: i ? `background:var(--heat-${i})` : null }),
        el("figcaption", { text: b.label })));
    });
    for (const x of extras) {
      box.append(el("figure", { class: "key-extra" }, el("span", { class: `swatch ${x.cls}` }), el("figcaption", { text: x.label })));
    }
  }

  // Rows by months, with summary columns on the right. Shared by both modes.
  // rows: [{ name, cls, spacer, cells: Map(month -> { bin, text, value, tip, cls }) }]
  // extras: [{ head, title, width, cls, cell: (row) => ({ text, sup, title }) }]
  function heatGrid({ grid, table, months, compact, rows, extras, caption, rowHeader, gapLabel, minWidth }) {
    grid.classList.toggle("compact", compact);
    grid.style.setProperty("--months", months.length);
    grid.style.setProperty("--extra-cols", extras.map((x) => x.width).join(" "));
    grid.style.minWidth = minWidth || "";
    grid.replaceChildren(el("div", { class: "hm-colhead" }));
    months.forEach((m, i) => {
      const mark = monthLabel(m) === "Jan" || i === 0;
      const gap = !rows.some((r) => r.cells.has(m));
      const long = monthLabel(m, { month: "long", year: "numeric" });
      const title = gap ? `${long}: ${gapLabel || "not published"}` : compact ? long : null;
      const cls = `hm-colhead${mark ? " year-start" : ""}${gap ? " gap" : ""}`;
      if (compact) {
        // Too narrow for every month: label the year at January and the first column
        grid.append(el("div", { class: cls, title }, mark ? monthLabel(m, { year: "numeric" }) : ""));
      } else {
        grid.append(el("div", { class: cls, title },
          monthLabel(m), mark ? el("br") : null, mark ? monthLabel(m, { year: "numeric" }) : null));
      }
    });
    for (const x of extras) grid.append(el("div", { class: "hm-colhead hm-total-head", title: x.title || null, text: x.head }));

    for (const row of rows) {
      const rc = row.cls ? ` ${row.cls}` : "";
      grid.append(el("div", { class: `hm-rowhead${rc}`, text: row.name }));
      for (const m of months) {
        const c = row.cells.get(m);
        if (!c) { grid.append(el("div", { class: "hm-cell empty", "aria-hidden": "true" })); continue; }
        const cell = el("div", {
          class: `hm-cell${c.cls ? ` ${c.cls}` : ""}`, "data-bin": c.bin, role: "img", "aria-label": c.tip,
          text: compact ? "" : (c.text ?? ""),
        });
        cell.addEventListener("pointermove", (ev) => showTip(ev, c.tip));
        cell.addEventListener("pointerleave", hideTip);
        grid.append(cell);
      }
      for (const x of extras) {
        const v = x.cell(row);
        grid.append(el("div", { class: `${x.cls || "hm-total"}${rc}`, title: v.title || null }, v.text, v.sup ? el("sup", { text: v.sup }) : null));
      }
      if (row.spacer) grid.append(el("div", { class: "hm-spacer", "aria-hidden": "true" }));
    }

    table.replaceChildren(el("table", {},
      el("caption", { class: "visually-hidden", text: caption }),
      el("thead", {}, el("tr", {},
        el("th", { scope: "col", text: rowHeader }),
        months.map((m) => el("th", { scope: "col", text: monthLabel(m, { month: "short", year: "2-digit" }) })),
        extras.map((x) => el("th", { scope: "col", text: x.head })))),
      el("tbody", {}, rows.map((row) => el("tr", {},
        el("th", { scope: "row", text: row.name }),
        months.map((m) => el("td", { text: row.cells.get(m) ? row.cells.get(m).value : "–" })),
        extras.map((x) => { const v = x.cell(row); return el("td", { text: `${v.text}${v.sup || ""}` }); }))))));
  }

  function renderHeatmap() {
    const { months, rows } = heatRows();
    const wide = state.heatPeriod === "all";
    const gridRows = rows.map((row) => {
      const cells = new Map();
      for (const m of months) {
        const c = row.cells.get(m);
        if (!c) continue;
        cells.set(m, {
          bin: binFor(c.reliability_pct),
          text: c.reliability_pct < LABEL_BELOW ? Math.round(c.reliability_pct) : "",
          value: fmtPct(c.reliability_pct),
          tip: `${row.name}, ${monthLabel(m, { month: "long", year: "numeric" })}: ${fmtPct(c.reliability_pct)} of ${fmtInt(c.scheduled)} sailings ran (${fmtInt(c.cancelled)} cancelled, ${c.routes} ${c.routes === 1 ? "route" : "routes"})`,
        });
      }
      return { ...row, cells };
    });
    const extras = [{
      head: wide ? `${monthLabel(months[0], { month: "short", year: "numeric" })} on` : "12 months",
      width: wide ? "5.2rem" : "4.6rem",
      cell: (row) => ({
        text: fmtPct(row.total),
        sup: row.covered < months.length ? "*" : null,
        title: row.covered < months.length ? `${row.covered} of ${months.length} months published` : null,
      }),
    }];
    if (!wide) {
      extras.push({
        head: "On year before", width: "6.2rem", cls: "hm-change",
        cell: (row) => ({
          text: row.change == null ? "–" : `${fmtChange(row.change)} pts`,
          title: row.change == null ? "Needs two full years of figures" : "Change in percentage points against the 12 months before",
        }),
      });
    }
    heatGrid({
      grid: $("#heatmap"), table: $("#heat-table"), months, compact: wide, rows: gridRows, extras,
      caption: "Share of scheduled sailings that ran, by island and month", rowHeader: "Island or area",
    });
    const partial = rows.filter((r) => r.covered < months.length).map((r) => r.name);
    $("#heat-note").textContent = partial.length
      ? `* Not every month is published for ${partial.join(", ")}. CalMac stopped publishing figures for its smallest routes after July 2026.`
      : "";
  }

  function setHeatPeriod(period) {
    state.heatPeriod = period;
    document.querySelectorAll("[data-period]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.period === period)));
    renderHeatmap();
  }

  // ---------- Tooltip ----------

  const tipEl = $("#tooltip");
  function showTip(ev, text) {
    tipEl.textContent = text;
    tipEl.hidden = false;
    let x, y;
    if (ev.clientX != null && ev.type !== "focus") {
      x = ev.clientX; y = ev.clientY;
    } else {
      const r = ev.target.getBoundingClientRect();
      x = r.left + r.width / 2; y = r.top;
    }
    const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    tipEl.style.left = `${Math.min(window.innerWidth - w - 8, Math.max(8, x - w / 2))}px`;
    tipEl.style.top = `${Math.max(8, y - h - 12)}px`;
  }
  function hideTip() { tipEl.hidden = true; }

  // ---------- Theme ----------

  function updateThemeButton() {
    const btn = $("#theme-toggle");
    btn.setAttribute("aria-label", isDark() ? "Switch to light theme" : "Switch to dark theme");
  }

  function applyTheme() {
    updateThemeButton();
    const mode = MODES[currentMode];
    if (mode && mode.onTheme) mode.onTheme();
  }

  $("#theme-toggle").addEventListener("click", () => {
    const next = isDark() ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("observatory-theme", next); } catch (e) {}
    applyTheme();
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (!document.documentElement.dataset.theme) applyTheme();
  });

  // ---------- Table toggles ----------

  // Each "Show as table" button names the heatmap and table it switches between
  document.querySelectorAll("[data-table-toggle]").forEach((btn) => {
    const [gridSel, tableSel] = btn.dataset.tableToggle.split(",");
    btn.addEventListener("click", () => {
      const showTable = btn.getAttribute("aria-pressed") !== "true";
      btn.setAttribute("aria-pressed", String(showTable));
      btn.textContent = showTable ? "Show as heatmap" : "Show as table";
      $(gridSel).hidden = showTable;
      $(tableSel).hidden = !showTable;
    });
  });

  document.querySelectorAll("[data-period]").forEach((b) => b.addEventListener("click", () => setHeatPeriod(b.dataset.period)));

  document.addEventListener("keydown", (e) => {
    const mode = MODES[currentMode];
    if (e.key === "Escape" && mode && mode.onEscape) mode.onEscape();
  });

  // The skip link goes to whichever panel is showing
  $(".skip").addEventListener("click", (e) => {
    e.preventDefault();
    const panel = $(MODES[currentMode].panel);
    panel.focus();
    panel.scrollIntoView({ block: "start" });
  });

  // ---------- Live updates ----------

  function subscribe() {
    db.channel("status-changes")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "status_snapshots" }, (payload) => {
        clearTimeout(subscribe.t);
        subscribe.pending = (subscribe.pending || []).concat(payload.new.route_id);
        // Changes arrive in a burst from one collector run: refresh once
        subscribe.t = setTimeout(() => {
          const ids = subscribe.pending;
          subscribe.pending = [];
          refreshLive(ids);
        }, 1500);
      })
      .subscribe();
    // The run log isn't streamed, so refresh the "checked" time and data every 5 minutes
    setInterval(() => refreshLive(), 5 * 60 * 1000);
  }

  // ---------- Modes ----------

  let currentMode = null;
  let ferryLoading = null;

  async function loadFerries() {
    if (!ferryLoading) {
      ferryLoading = fetchAll().then(() => {
        state.loaded = true;
        subscribe();
      });
    }
    return ferryLoading;
  }

  const MODES = {
    ferries: {
      docTitle: "Scotland ferry reliability: live status and three years of history",
      panel: "#routes",
      async enter() {
        routeLayer.addTo(map);
        renderChecked();
        try {
          await loadFerries();
        } catch (err) {
          console.error(err);
          ferryLoading = null;
          if (currentMode !== "ferries") return;
          map.setView([56.6, -6.0], 7);
          setChecked("Couldn't load the data. Check your connection and reload the page.", true);
          $("#route-groups").replaceChildren(el("p", { class: "muted", text: "Routes couldn't be loaded." }));
          return;
        }
        if (currentMode !== "ferries") return;
        drawRoutes(true);
        renderPanel();
        renderChecked();
        renderHeatmap();
      },
      leave() {
        map.removeLayer(routeLayer);
        hideTip();
      },
      renderChecked: renderFerryChecked,
      onTheme() { if (state.loaded) drawRoutes(); },
      onEscape() { if (state.selected) clearSelection(); },
    },
  };

  function parseHash() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h === "chargers" || h.startsWith("chargers/")) return { mode: "chargers", sub: h.slice(9) || null };
    if (h === "ferries" || h === "") return { mode: "ferries", sub: null };
    return null; // some other in-page link: leave the mode alone
  }

  function setMode(mode, sub = null) {
    if (!MODES[mode]) mode = "ferries";
    document.documentElement.dataset.mode = mode;
    document.querySelectorAll("[data-mode-link]").forEach((a) => {
      if (a.dataset.modeLink === mode) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    document.title = MODES[mode].docTitle;
    if (currentMode === mode) {
      if (MODES[mode].onSub) MODES[mode].onSub(sub);
      return;
    }
    if (currentMode && MODES[currentMode].leave) MODES[currentMode].leave();
    currentMode = mode;
    MODES[mode].enter(sub);
  }

  window.addEventListener("hashchange", () => {
    const route = parseHash();
    if (route) setMode(route.mode, route.sub);
  });

  // ---------- Shared with chargers.js ----------

  window.Observatory = {
    db, CFG, TZ, $, el, fmtPct, fmtInt, monthLabel, fmtWhen, relTime, cssVar, isDark, fetchRows,
    showTip, hideTip, iconSvg, heatGrid, renderHeatKey, setChecked, fitTo,
    get map() { return map; },
    get mode() { return currentMode; },
    renderChecked,
    register(name, mode) { MODES[name] = mode; },
  };

  // ---------- Start ----------

  function start() {
    $("#calmac-link").href = CFG.calmacStatusPage;
    document.querySelectorAll("[data-repo-link]").forEach((a) => { a.href = CFG.repoUrl; });
    updateThemeButton();
    initMap();
    renderHeatKey($("#heat-key"), BINS, "Sailings that ran:");
    setInterval(renderChecked, 60 * 1000);
    const route = parseHash() || { mode: "ferries", sub: null };
    setMode(route.mode, route.sub);
  }

  // Runs once chargers.js has registered its mode
  document.addEventListener("DOMContentLoaded", start);
})();
