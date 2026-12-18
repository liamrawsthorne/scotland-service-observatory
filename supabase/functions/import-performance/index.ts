// Loads monthly route performance from data/calmac_route_months.csv in the GitHub repo.
// The weekly GitHub Action updates that file from CalMac's reports, commits it, then calls
// this function with the commit it made, so the database always matches a commit.
// Re-running is harmless: rows are upserted on (route_id, month).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SOURCE = "calmac-monthly";
const REPO = "liamrawsthorne/scotland-service-observatory";
const PATH = "data/calmac_route_months.csv";
const MIN_INTERVAL_MS = 60_000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// Small CSV parser: handles quoted fields with commas and doubled quotes
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows;
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

Deno.serve(async (req) => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  const ref = typeof body.ref === "string" && /^[0-9a-f]{7,40}$|^main$/.test(body.ref) ? body.ref : "main";

  const { data: last } = await supabase.from("collector_runs").select("started_at")
    .eq("source", SOURCE).order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (last && Date.now() - new Date(last.started_at).getTime() < MIN_INTERVAL_MS) {
    return json({ skipped: true, reason: "ran less than a minute ago" }, 429);
  }
  const { data: run, error: runError } = await supabase.from("collector_runs")
    .insert({ source: SOURCE }).select("id").single();
  if (runError) return json({ ok: false, error: runError.message }, 500);

  try {
    const res = await fetch(`https://raw.githubusercontent.com/${REPO}/${ref}/${PATH}`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`GitHub responded ${res.status} for ${PATH} at ${ref}`);
    const rows = parseCsv(await res.text());
    if (!rows.length) throw new Error("The CSV has no rows");

    const { data: routes, error: routesError } = await supabase.from("routes").select("id, slug");
    if (routesError) throw routesError;
    const routeId = new Map(routes!.map((r) => [r.slug, r.id]));
    const unmatched = [...new Set(rows.filter((r) => !routeId.has(r.route_slug)).map((r) => r.route_slug))];

    const operator = await supabase.from("operators").select("id").eq("slug", "calmac").single();
    if (operator.error) throw operator.error;
    const urls = [...new Set(rows.map((r) => r.source_url))];
    const { data: sources, error: srcError } = await supabase.from("data_sources")
      .upsert(urls.map((url) => ({ operator_id: operator.data.id, title: "CalMac performance report", url })), { onConflict: "url" })
      .select("id, url");
    if (srcError) throw srcError;
    const sourceId = new Map(sources!.map((s) => [s.url, s.id]));

    const records = rows.filter((r) => routeId.has(r.route_slug)).map((r) => ({
      route_id: routeId.get(r.route_slug),
      month: r.month,
      scheduled: Number(r.scheduled),
      operated: Number(r.operated),
      additional: Number(r.additional),
      diverted: Number(r.diverted),
      cancelled: Number(r.cancelled),
      on_time: Number(r.on_time),
      late: Number(r.late),
      reliability_pct: Number(r.reliability_pct),
      punctuality_pct: Number(r.punctuality_pct),
      source_id: sourceId.get(r.source_url),
      ingested_at: new Date().toISOString(),
    }));
    for (let i = 0; i < records.length; i += 500) {
      const { error } = await supabase.from("route_monthly_performance")
        .upsert(records.slice(i, i + 500), { onConflict: "route_id,month" });
      if (error) throw error;
    }

    await supabase.from("collector_runs").update({
      finished_at: new Date().toISOString(), ok: true, routes_seen: routeId.size,
      changes: records.length, unmatched_codes: unmatched.length ? unmatched : null,
    }).eq("id", run.id);
    return json({ ok: true, ref, rows: records.length, unmatched });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await supabase.from("collector_runs").update({
      finished_at: new Date().toISOString(), ok: false, error: message.slice(0, 1000),
    }).eq("id", run.id);
    return json({ ok: false, error: message }, 502);
  }
});
