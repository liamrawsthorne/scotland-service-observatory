-- EV charging: ChargePlace Scotland, read from Chargewatch's published state every 15 minutes

create table public.council_areas (
  id smallint generated always as identity primary key,
  slug text not null unique,
  name text not null unique
);

create table public.charge_sites (
  id text primary key,                         -- Chargewatch site id, e.g. cps:96214
  operator_id smallint not null references public.operators (id),
  name text not null,
  place text,
  council_area_id smallint references public.council_areas (id),
  owner text,
  max_kw numeric(6, 1),
  location extensions.geography(point, 4326),
  state text not null check (state in ('working', 'mixed', 'down', 'dark', 'silent')),
  chargers jsonb not null default '[]',        -- [{id, ref, state, kw, plugs, sockets, since}]
  last_heard_at timestamptz,                   -- for sites that have gone quiet
  state_since timestamptz not null default now(), -- first seen in this state here
  fingerprint text,
  updated_at timestamptz not null default now()
);
create index charge_sites_council_idx on public.charge_sites (council_area_id);
create index charge_sites_operator_idx on public.charge_sites (operator_id);
create index charge_sites_state_idx on public.charge_sites (state);

-- Site state changes, the history this project keeps for itself
create table public.charge_site_changes (
  id bigint generated always as identity primary key,
  site_id text not null references public.charge_sites (id) on delete cascade,
  observed_at timestamptz not null default now(),
  state text not null,
  previous_state text,
  run_id bigint references public.collector_runs (id) on delete set null
);
create index charge_site_changes_site_idx on public.charge_site_changes (site_id, observed_at desc);
create index charge_site_changes_run_idx on public.charge_site_changes (run_id);

-- Network headline at every import, for a chart of chargers working over time
create table public.charging_network_snapshots (
  as_of timestamptz primary key,
  chargers integer not null,
  working integer not null,
  partial integer not null,
  broken integer not null,
  dark integer not null,
  silent integer not null,
  sockets integer,
  sockets_working integer,
  sockets_broken integer,
  sockets_dark integer,
  feed_outage boolean not null default false
);

-- Latest Chargewatch figures per council area
create table public.council_charging_stats (
  council_area_id smallint primary key references public.council_areas (id) on delete cascade,
  as_of timestamptz not null,
  period_from timestamptz,
  tracked_hours numeric(8, 1),
  chargers integer,
  working_now integer,
  partial_now integer,
  broken_now integer,
  dark_now integer,
  silent integer,
  working_share_now numeric(5, 4),
  working_share numeric(5, 4),                 -- share of socket time working
  working_share_no_signal_counted numeric(5, 4),
  broken_share numeric(5, 4),
  dark_share numeric(5, 4),
  published_uptime numeric(5, 2)               -- ChargePlace Scotland's latest monthly figure
);

-- ChargePlace Scotland's published monthly uptime, Scotland-wide and per council
create table public.network_monthly_uptime (
  operator_id smallint not null references public.operators (id),
  month date not null check (extract(day from month) = 1),
  uptime_pct numeric(5, 2),
  chargers integer,
  copied boolean not null default false,       -- figures identical to the month before
  primary key (operator_id, month)
);

create table public.council_monthly_uptime (
  council_area_id smallint not null references public.council_areas (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  uptime_pct numeric(5, 2),
  chargers integer,
  primary key (council_area_id, month)
);
create index council_monthly_uptime_month_idx on public.council_monthly_uptime (month);

alter table public.council_areas enable row level security;
alter table public.charge_sites enable row level security;
alter table public.charge_site_changes enable row level security;
alter table public.charging_network_snapshots enable row level security;
alter table public.council_charging_stats enable row level security;
alter table public.network_monthly_uptime enable row level security;
alter table public.council_monthly_uptime enable row level security;

create policy "Public read" on public.council_areas for select to anon, authenticated using (true);
create policy "Public read" on public.charge_sites for select to anon, authenticated using (true);
create policy "Public read" on public.charge_site_changes for select to anon, authenticated using (true);
create policy "Public read" on public.charging_network_snapshots for select to anon, authenticated using (true);
create policy "Public read" on public.council_charging_stats for select to anon, authenticated using (true);
create policy "Public read" on public.network_monthly_uptime for select to anon, authenticated using (true);
create policy "Public read" on public.council_monthly_uptime for select to anon, authenticated using (true);

-- One row per site for the map
create view public.charge_site_map
with (security_invoker = true) as
select
  s.id,
  s.name,
  s.place,
  c.name as council,
  s.owner,
  s.max_kw,
  extensions.st_y(s.location::extensions.geometry) as lat,
  extensions.st_x(s.location::extensions.geometry) as lon,
  s.state,
  s.state_since,
  s.last_heard_at,
  s.chargers
from public.charge_sites s
left join public.council_areas c on c.id = s.council_area_id
where s.location is not null;

-- Council figures with the latest published month beside them
create view public.council_charging
with (security_invoker = true) as
select
  c.id as council_area_id,
  c.slug,
  c.name,
  st.as_of,
  st.tracked_hours,
  st.chargers,
  st.working_now,
  st.partial_now,
  st.broken_now,
  st.dark_now,
  st.silent,
  st.working_share_now,
  st.working_share,
  st.working_share_no_signal_counted,
  st.published_uptime,
  pub.month as published_month
from public.council_areas c
left join public.council_charging_stats st on st.council_area_id = c.id
left join lateral (
  select max(month) as month from public.council_monthly_uptime u where u.council_area_id = c.id
) pub on true;

insert into public.operators (slug, name, mode, website)
values ('chargeplace-scotland', 'ChargePlace Scotland', 'ev_charging', 'https://chargeplacescotland.org')
on conflict (slug) do nothing;

alter publication supabase_realtime add table public.charge_site_changes;
