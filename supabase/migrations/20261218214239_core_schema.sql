create extension if not exists postgis with schema extensions;

-- Who runs the service
create table public.operators (
  id smallint generated always as identity primary key,
  slug text not null unique,
  name text not null,
  mode text not null check (mode in ('ferry', 'rail', 'bus', 'ev_charging')),
  website text
);

-- Islands and mainland areas a service connects
create table public.places (
  id smallint generated always as identity primary key,
  slug text not null unique,
  name text not null,
  kind text not null default 'island' check (kind in ('island', 'island_group', 'peninsula', 'mainland')),
  location extensions.geography(point, 4326)
);

create table public.routes (
  id integer generated always as identity primary key,
  operator_id smallint not null references public.operators (id),
  slug text not null unique,
  name text not null,
  path extensions.geography(linestring, 4326),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index routes_operator_id_idx on public.routes (operator_id);

create table public.route_places (
  route_id integer not null references public.routes (id) on delete cascade,
  place_id smallint not null references public.places (id) on delete cascade,
  primary key (route_id, place_id)
);
create index route_places_place_id_idx on public.route_places (place_id);

-- Where each figure came from
create table public.data_sources (
  id integer generated always as identity primary key,
  operator_id smallint references public.operators (id),
  title text not null,
  url text not null unique,
  period_start date,
  period_end date,
  retrieved_at timestamptz not null default now()
);
create index data_sources_operator_id_idx on public.data_sources (operator_id);

-- Published monthly performance, one row per route per month
create table public.route_monthly_performance (
  route_id integer not null references public.routes (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  scheduled integer check (scheduled >= 0),
  operated integer check (operated >= 0),
  additional integer check (additional >= 0),
  diverted integer check (diverted >= 0),
  cancelled integer check (cancelled >= 0),
  on_time integer check (on_time >= 0),
  late integer check (late >= 0),
  reliability_pct numeric(5, 2) check (reliability_pct between 0 and 100),
  punctuality_pct numeric(5, 2) check (punctuality_pct between 0 and 100),
  source_id integer references public.data_sources (id),
  ingested_at timestamptz not null default now(),
  primary key (route_id, month)
);
create index route_monthly_performance_month_idx on public.route_monthly_performance (month);
create index route_monthly_performance_source_id_idx on public.route_monthly_performance (source_id);

-- Live status, logged every few minutes once the collector runs
create type public.service_status as enum ('normal', 'be_aware', 'disrupted', 'cancelled', 'unknown');

create table public.status_snapshots (
  id bigint generated always as identity primary key,
  route_id integer not null references public.routes (id) on delete cascade,
  observed_at timestamptz not null default now(),
  status public.service_status not null,
  message text,
  source_url text
);
create index status_snapshots_route_observed_idx on public.status_snapshots (route_id, observed_at desc);

-- Public data: anyone can read, only the service role can write
alter table public.operators enable row level security;
alter table public.places enable row level security;
alter table public.routes enable row level security;
alter table public.route_places enable row level security;
alter table public.data_sources enable row level security;
alter table public.route_monthly_performance enable row level security;
alter table public.status_snapshots enable row level security;

create policy "Public read" on public.operators for select to anon, authenticated using (true);
create policy "Public read" on public.places for select to anon, authenticated using (true);
create policy "Public read" on public.routes for select to anon, authenticated using (true);
create policy "Public read" on public.route_places for select to anon, authenticated using (true);
create policy "Public read" on public.data_sources for select to anon, authenticated using (true);
create policy "Public read" on public.route_monthly_performance for select to anon, authenticated using (true);
create policy "Public read" on public.status_snapshots for select to anon, authenticated using (true);

-- Rolling 12-month reliability per route, weighted by sailings
create view public.route_reliability_12m
with (security_invoker = true) as
with latest as (select max(month) as m from public.route_monthly_performance)
select
  r.id as route_id,
  r.slug,
  r.name,
  o.name as operator,
  min(p.month) as period_start,
  max(p.month) as period_end,
  count(*) as months,
  sum(p.scheduled) as scheduled,
  sum(p.cancelled) as cancelled,
  round(100.0 * sum(p.operated - p.additional) / nullif(sum(p.scheduled), 0), 1) as reliability_pct,
  round(100.0 * sum(p.on_time) / nullif(sum(p.on_time + p.late), 0), 1) as punctuality_pct,
  min(p.reliability_pct) as worst_month_reliability_pct
from public.route_monthly_performance p
join public.routes r on r.id = p.route_id
join public.operators o on o.id = r.operator_id
cross join latest
where p.month > latest.m - interval '12 months'
group by r.id, r.slug, r.name, o.name;

-- Monthly reliability per island or area, across all routes serving it
create view public.place_monthly_reliability
with (security_invoker = true) as
select
  pl.id as place_id,
  pl.slug,
  pl.name,
  p.month,
  count(distinct p.route_id) as routes,
  sum(p.scheduled) as scheduled,
  sum(p.cancelled) as cancelled,
  round(100.0 * sum(p.operated - p.additional) / nullif(sum(p.scheduled), 0), 1) as reliability_pct
from public.route_monthly_performance p
join public.route_places rp on rp.route_id = p.route_id
join public.places pl on pl.id = rp.place_id
group by pl.id, pl.slug, pl.name, p.month;

comment on table public.route_monthly_performance is 'Monthly reliability and punctuality as published by the operator. reliability_pct and punctuality_pct are the operator''s own figures.';
comment on view public.route_reliability_12m is 'Last 12 published months per route; reliability = (operated - additional) / scheduled, weighted by sailings.';
