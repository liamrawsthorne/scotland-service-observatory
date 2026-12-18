create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Operator's own codes, so live feeds can be matched reliably
alter table public.routes add column external_code text;
alter table public.routes add column is_freight boolean not null default false;
alter table public.routes add constraint routes_operator_external_code_key unique (operator_id, external_code);

alter table public.places add column external_code text unique;

-- Live routes do not always match how performance is published
-- (e.g. Uig - Tarbert and Uig - Lochmaddy are reported together)
create table public.route_reporting_links (
  live_route_id integer not null references public.routes (id) on delete cascade,
  performance_route_id integer not null references public.routes (id) on delete cascade,
  primary key (live_route_id, performance_route_id)
);
create index route_reporting_links_performance_idx on public.route_reporting_links (performance_route_id);

-- One row per collector run, so gaps in coverage are visible
create table public.collector_runs (
  id bigint generated always as identity primary key,
  source text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  routes_seen integer,
  changes integer,
  unmatched_codes text[],
  error text
);
create index collector_runs_source_started_idx on public.collector_runs (source, started_at desc);

-- Snapshots are written only when a route's status or notices change
alter table public.status_snapshots add column raw_status text;
alter table public.status_snapshots add column notices jsonb;
alter table public.status_snapshots add column fingerprint text;
alter table public.status_snapshots add column run_id bigint references public.collector_runs (id) on delete set null;
create index status_snapshots_run_id_idx on public.status_snapshots (run_id);

alter table public.route_reporting_links enable row level security;
alter table public.collector_runs enable row level security;
create policy "Public read" on public.route_reporting_links for select to anon, authenticated using (true);
create policy "Public read" on public.collector_runs for select to anon, authenticated using (true);

-- Latest known status per route
create view public.route_current_status
with (security_invoker = true) as
select distinct on (s.route_id)
  s.route_id,
  r.slug,
  r.name,
  s.status,
  s.raw_status,
  s.message,
  s.notices,
  s.fingerprint,
  s.observed_at as status_since
from public.status_snapshots s
join public.routes r on r.id = s.route_id
order by s.route_id, s.observed_at desc;

comment on table public.status_snapshots is 'Change log of live route status. A row is written only when status or notices change; collector_runs shows when the feed was checked.';
