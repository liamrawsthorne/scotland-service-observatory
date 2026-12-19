-- Network-wide time shares for Chargewatch's window, so the site can show Scotland's
-- figure beside each council's, and per-site charger counts for the map and lists.
alter table public.charging_network_snapshots
  add column if not exists period_from timestamptz,
  add column if not exists tracked_hours numeric,
  add column if not exists working_share numeric,
  add column if not exists broken_share numeric,
  add column if not exists dark_share numeric,
  add column if not exists regulations_share numeric;

comment on column public.charging_network_snapshots.working_share is 'Share of socket time working across the network since period_from (Chargewatch)';
comment on column public.charging_network_snapshots.regulations_share is 'Share of socket time that counts as reliable under the Public Charge Point Regulations, where unknown counts as reliable';

create or replace view public.charge_site_map with (security_invoker = true) as
select s.id,
       s.name,
       s.place,
       c.name as council,
       s.owner,
       s.max_kw,
       st_y(s.location::geometry) as lat,
       st_x(s.location::geometry) as lon,
       s.state,
       s.state_since,
       s.last_heard_at,
       s.chargers,
       coalesce(n.total, 0) as charger_count,
       coalesce(n.working, 0) as working_count,
       coalesce(n.partial, 0) as partial_count,
       coalesce(n.broken, 0) as broken_count,
       coalesce(n.dark, 0) as dark_count,
       coalesce(n.silent, 0) as silent_count
from public.charge_sites s
left join public.council_areas c on c.id = s.council_area_id
left join lateral (
  select count(*) as total,
         count(*) filter (where ch->>'state' = 'working') as working,
         count(*) filter (where ch->>'state' = 'partial') as partial,
         count(*) filter (where ch->>'state' = 'broken') as broken,
         count(*) filter (where ch->>'state' = 'dark') as dark,
         count(*) filter (where ch->>'state' = 'silent') as silent
  from jsonb_array_elements(s.chargers) ch
) n on true
where s.location is not null;

create or replace view public.council_charging with (security_invoker = true) as
select c.id as council_area_id,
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
       pub.month as published_month,
       st.broken_share,
       st.dark_share,
       st.period_from
from public.council_areas c
left join public.council_charging_stats st on st.council_area_id = c.id
left join lateral (
  select max(u.month) as month from public.council_monthly_uptime u where u.council_area_id = c.id
) pub on true;

grant select on public.charge_site_map, public.council_charging to anon, authenticated;
