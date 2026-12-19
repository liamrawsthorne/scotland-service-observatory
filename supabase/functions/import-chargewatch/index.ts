// Imports ChargePlace Scotland charger status from Chargewatch's published state file.
// Chargewatch (github.com/liamrawsthorne/chargewatch) polls the operator's open data feed
// every 15 minutes and publishes the result. This function runs every 15 minutes from
// pg_cron, keeps each site's current state, logs every site state change, stores the
// network headline and council figures, and loads ChargePlace Scotland's published
// monthly uptime when a new month appears.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SOURCE = "chargewatch";
const STATE_URL = "https://liamrawsthorne.github.io/chargewatch/api/state-7d.json";
const MIN_INTERVAL_MS = 300_000;

type Charger = {
  id: string; ref: string; state: string; kw: number | null; plugs: string[];
  sockets: string[]; since: number | null; known: boolean; rel: number | null; pub: number | null;
};
type Site = {
  id: string; name: string; place: string | null; area: string | null; lat: number; lon: number;
  state: string; owner: string | null; kw: number | null; heard: number | null; chargers: Charger[];
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async () => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const { data: last } = await db.from("collector_runs").select("started_at")
    .eq("source", SOURCE).order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (last && Date.now() - new Date(last.started_at).getTime() < MIN_INTERVAL_MS) {
    return json({ skipped: true, reason: "ran less than 5 minutes ago" }, 429);
  }
  const { data: run, error: runError } = await db.from("collector_runs").insert({ source: SOURCE }).select("id").single();
  if (runError) return json({ ok: false, error: runError.message }, 500);

  const finish = (fields: Record<string, unknown>) =>
    db.from("collector_runs").update({ finished_at: new Date().toISOString(), ...fields }).eq("id", run.id);

  try {
    const res = await fetch(STATE_URL, {
      headers: { "User-Agent": "ScotlandServiceObservatory/0.1" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Chargewatch responded ${res.status}`);
    const d = await res.json();
    const asOf = iso(d.as_of_ms);
    if (!asOf || !Array.isArray(d.sites)) throw new Error("Chargewatch's state file is missing as_of_ms or sites");
    const outage = Boolean(d.feed_outage);

    // Nothing new since the last import
    const { data: seen } = await db.from("charging_network_snapshots").select("as_of").eq("as_of", asOf).maybeSingle();
    if (seen) {
      await finish({ ok: true, routes_seen: d.sites.length, changes: 0 });
      return json({ ok: true, as_of: asOf, unchanged: true });
    }

    const { data: op, error: opError } = await db.from("operators").select("id").eq("slug", "chargeplace-scotland").single();
    if (opError) throw opError;

    // Council areas
    const names = [...new Set([...d.areas.map((a: { area: string }) => a.area), ...d.sites.map((s: Site) => s.area)].filter(Boolean))] as string[];
    const { error: areaError } = await db.from("council_areas")
      .upsert(names.map((name) => ({ name, slug: slug(name) })), { onConflict: "name", ignoreDuplicates: true });
    if (areaError) throw areaError;
    const { data: areas } = await db.from("council_areas").select("id, name");
    const areaId = new Map(areas!.map((a) => [a.name, a.id]));

    // Current sites, paged past the 1,000-row limit
    const existing = new Map<string, { state: string; fingerprint: string | null; state_since: string }>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from("charge_sites").select("id, state, fingerprint, state_since").range(from, from + 999);
      if (error) throw error;
      for (const r of data) existing.set(r.id, r);
      if (data.length < 1000) break;
    }

    const siteRows = [];
    const changes = [];
    if (!outage) {
      for (const s of d.sites as Site[]) {
        const chargers = s.chargers.map((c) => ({
          id: c.id, ref: c.ref, state: c.state, kw: c.kw, plugs: c.plugs, sockets: c.sockets,
          since: iso(c.since), known: c.known, rel: c.rel, pub: c.pub,
        }));
        const fingerprint = await sha256(JSON.stringify([s.state, s.name, s.owner, chargers.map((c) => [c.ref, c.state, c.sockets, c.since])]));
        const prev = existing.get(s.id);
        if (prev && prev.fingerprint === fingerprint) continue;
        const changed = !prev || prev.state !== s.state;
        siteRows.push({
          id: s.id, operator_id: op.id, name: s.name, place: s.place, council_area_id: s.area ? areaId.get(s.area) : null,
          owner: s.owner, max_kw: s.kw, location: `SRID=4326;POINT(${s.lon} ${s.lat})`, state: s.state, chargers,
          last_heard_at: iso(s.heard), state_since: changed ? asOf : prev!.state_since, fingerprint, updated_at: new Date().toISOString(),
        });
        if (changed) changes.push({ site_id: s.id, observed_at: asOf, state: s.state, previous_state: prev ? prev.state : null, run_id: run.id });
      }
      for (let i = 0; i < siteRows.length; i += 400) {
        const { error } = await db.from("charge_sites").upsert(siteRows.slice(i, i + 400), { onConflict: "id" });
        if (error) throw error;
      }
      for (let i = 0; i < changes.length; i += 1000) {
        const { error } = await db.from("charge_site_changes").insert(changes.slice(i, i + 1000));
        if (error) throw error;
      }

      // Council figures for Chargewatch's window
      const stats = d.areas.filter((a: { area: string }) => areaId.has(a.area)).map((a: Record<string, number | string | null>) => ({
        council_area_id: areaId.get(a.area as string), as_of: asOf, period_from: iso(d.from_ms), tracked_hours: d.tracked_hours,
        chargers: a.chargers, working_now: a.working_now, partial_now: a.partial_now, broken_now: a.broken_now,
        dark_now: a.dark_now, silent: a.silent, working_share_now: a.working_share_now, working_share: a.rel,
        working_share_no_signal_counted: a.rel_no_signal_counted, broken_share: a.broken, dark_share: a.dark,
        published_uptime: a.published,
      }));
      const { error: statsError } = await db.from("council_charging_stats").upsert(stats, { onConflict: "council_area_id" });
      if (statsError) throw statsError;
    }

    const n = d.now || {};
    const p = d.period || {};
    const { error: snapError } = await db.from("charging_network_snapshots").upsert({
      as_of: asOf, chargers: n.chargers ?? 0, working: n.working ?? 0, partial: n.partial ?? 0, broken: n.broken ?? 0,
      dark: n.dark ?? 0, silent: n.silent_chargers ?? 0, sockets: n.sockets, sockets_working: n.sockets_working,
      sockets_broken: n.sockets_broken, sockets_dark: n.sockets_dark, feed_outage: outage,
      period_from: iso(d.from_ms), tracked_hours: d.tracked_hours ?? null, working_share: p.working ?? null,
      broken_share: p.broken ?? null, dark_share: p.dark ?? null, regulations_share: p.as_regulations_count_it ?? null,
    }, { onConflict: "as_of", ignoreDuplicates: true });
    if (snapError) throw snapError;

    // Published monthly uptime: load when Chargewatch has a month we don't
    const history = (d.official_history || []) as { m: string; up: number; n: number; copied: boolean; areas: Record<string, [number, number]> }[];
    let monthsLoaded = 0;
    if (history.length) {
      const { data: latest } = await db.from("network_monthly_uptime").select("month")
        .eq("operator_id", op.id).order("month", { ascending: false }).limit(1).maybeSingle();
      const newest = `${history[history.length - 1].m}-01`;
      if (!latest || latest.month < newest) {
        const missing = [...new Set(history.flatMap((h) => Object.keys(h.areas || {})))].filter((a) => !areaId.has(a));
        if (missing.length) {
          await db.from("council_areas").upsert(missing.map((name) => ({ name, slug: slug(name) })), { onConflict: "name", ignoreDuplicates: true });
          const { data: more } = await db.from("council_areas").select("id, name");
          for (const a of more!) areaId.set(a.name, a.id);
        }
        const { error: netError } = await db.from("network_monthly_uptime").upsert(
          history.map((h) => ({ operator_id: op.id, month: `${h.m}-01`, uptime_pct: h.up, chargers: h.n, copied: Boolean(h.copied) })),
          { onConflict: "operator_id,month" },
        );
        if (netError) throw netError;
        const councilRows = history.flatMap((h) => Object.entries(h.areas || {}).map(([name, [up, count]]) => ({
          council_area_id: areaId.get(name), month: `${h.m}-01`, uptime_pct: up, chargers: count,
        })));
        for (let i = 0; i < councilRows.length; i += 1000) {
          const { error } = await db.from("council_monthly_uptime").upsert(councilRows.slice(i, i + 1000), { onConflict: "council_area_id,month" });
          if (error) throw error;
        }
        monthsLoaded = history.length;
      }
    }

    await finish({ ok: true, routes_seen: d.sites.length, changes: changes.length });
    return json({ ok: true, as_of: asOf, outage, sites_updated: siteRows.length, state_changes: changes.length, months_loaded: monthsLoaded });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await finish({ ok: false, error: message.slice(0, 1000) });
    return json({ ok: false, error: message }, 502);
  }
});
