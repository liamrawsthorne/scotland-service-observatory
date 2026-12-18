// Collects CalMac's live route status and records changes.
// Runs every 5 minutes from pg_cron. Writes a status_snapshots row only when a
// route's headline status or its notices change; every run is logged in
// collector_runs so gaps in coverage are visible.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SOURCE = "calmac";
const CALMAC_GRAPHQL = "https://www.calmac.co.uk/api/graphql";
const STATUS_PAGE = "https://www.calmac.co.uk/en-gb/service-status/";
const MIN_INTERVAL_MS = 120_000; // never hit CalMac more than once every 2 minutes

const QUERY = `query {
  routes {
    routeCode
    name
    status
    isFreight
    routeStatuses {
      id
      title
      status
      subStatus
      disruptionReason
      startDateTime
      endDateTime
      nextReviewDateTime
      updatedAtDateTime
    }
  }
}`;

const STATUS_MAP: Record<string, string> = {
  NORMAL: "normal",
  BE_AWARE: "be_aware",
  DISRUPTIONS: "disrupted",
  DISRUPTED: "disrupted",
  CANCELLED: "cancelled",
  SAILINGS_CANCELLED: "cancelled",
  ALL_SAILINGS_CANCELLED: "cancelled",
};

type Notice = {
  id: string;
  title: string | null;
  type: string | null;
  level: string | null;
  reason: string | null;
  start: string | null;
  end: string | null;
  next_review: string | null;
  updated: string | null;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async () => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  // Rate limit: skip if another run started recently
  const { data: last } = await supabase
    .from("collector_runs")
    .select("started_at")
    .eq("source", SOURCE)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last && Date.now() - new Date(last.started_at).getTime() < MIN_INTERVAL_MS) {
    return json({ skipped: true, reason: "ran less than 2 minutes ago" }, 429);
  }

  const { data: run, error: runError } = await supabase
    .from("collector_runs")
    .insert({ source: SOURCE })
    .select("id")
    .single();
  if (runError) return json({ ok: false, error: runError.message }, 500);

  try {
    const res = await fetch(CALMAC_GRAPHQL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "ScotlandServiceObservatory/0.1 (status history research)",
      },
      body: JSON.stringify({ query: QUERY }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`CalMac responded ${res.status}`);
    const body = await res.json();
    if (body.errors?.length) throw new Error(`CalMac GraphQL error: ${body.errors[0].message}`);
    const routes = body.data?.routes ?? [];
    if (!routes.length) throw new Error("CalMac returned no routes");

    const [{ data: known, error: knownError }, { data: current, error: currentError }] = await Promise.all([
      supabase.from("routes").select("id, external_code").not("external_code", "is", null),
      supabase.from("route_current_status").select("route_id, fingerprint"),
    ]);
    if (knownError) throw knownError;
    if (currentError) throw currentError;

    const routeIdByCode = new Map(known!.map((r) => [r.external_code, r.id]));
    const fingerprintByRoute = new Map(current!.map((c) => [c.route_id, c.fingerprint]));

    const unmatched: string[] = [];
    const rows = [];
    for (const r of routes) {
      const routeId = routeIdByCode.get(r.routeCode);
      if (!routeId) {
        if (!r.isFreight) unmatched.push(r.routeCode);
        continue;
      }
      const notices: Notice[] = (r.routeStatuses ?? [])
        .map((n: Record<string, string | null>) => ({
          id: String(n.id),
          title: n.title?.trim() ?? null,
          type: n.status,
          level: n.subStatus,
          reason: n.disruptionReason,
          start: n.startDateTime,
          end: n.endDateTime,
          next_review: n.nextReviewDateTime,
          updated: n.updatedAtDateTime,
        }))
        .sort((a: Notice, b: Notice) => a.id.localeCompare(b.id));

      const fingerprint = await sha256(`${r.status}|${JSON.stringify(notices)}`);
      if (fingerprintByRoute.get(routeId) === fingerprint) continue;

      const active = notices.filter((n) => n.level && n.level !== "NONE");
      rows.push({
        route_id: routeId,
        status: STATUS_MAP[r.status] ?? "unknown",
        raw_status: r.status,
        message: active.map((n) => n.title).filter(Boolean).join(" · ") || null,
        notices,
        fingerprint,
        source_url: STATUS_PAGE,
        run_id: run.id,
      });
    }

    if (rows.length) {
      const { error } = await supabase.from("status_snapshots").insert(rows);
      if (error) throw error;
    }

    await supabase.from("collector_runs").update({
      finished_at: new Date().toISOString(),
      ok: true,
      routes_seen: routes.length,
      changes: rows.length,
      unmatched_codes: unmatched.length ? unmatched : null,
    }).eq("id", run.id);

    return json({ ok: true, run_id: run.id, routes_seen: routes.length, changes: rows.length, unmatched });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await supabase.from("collector_runs").update({
      finished_at: new Date().toISOString(),
      ok: false,
      error: message.slice(0, 1000),
    }).eq("id", run.id);
    return json({ ok: false, run_id: run.id, error: message }, 502);
  }
});
