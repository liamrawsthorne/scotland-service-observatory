-- Everything the map needs for one live route, in one row
create view public.route_map
with (security_invoker = true) as
select
  r.id as route_id,
  r.slug,
  r.name,
  r.external_code,
  extensions.st_asgeojson(r.path, 5)::json as geometry,
  cs.status,
  cs.raw_status,
  cs.message,
  cs.notices,
  cs.status_since,
  perf.reliability_pct,
  perf.punctuality_pct,
  perf.cancelled,
  perf.scheduled,
  perf.period_start,
  perf.period_end,
  perf.reported_as,
  pl.places
from public.routes r
left join public.route_current_status cs on cs.route_id = r.id
left join lateral (
  select
    round(100.0 * sum(p.operated - p.additional) / nullif(sum(p.scheduled), 0), 1) as reliability_pct,
    round(100.0 * sum(p.on_time) / nullif(sum(p.on_time + p.late), 0), 1) as punctuality_pct,
    sum(p.cancelled) as cancelled,
    sum(p.scheduled) as scheduled,
    min(p.month) as period_start,
    max(p.month) as period_end,
    array_agg(distinct pr.name) filter (where pr.id <> r.id) as reported_as
  from public.route_reporting_links l
  join public.routes pr on pr.id = l.performance_route_id
  join public.route_monthly_performance p on p.route_id = l.performance_route_id
  where l.live_route_id = r.id
    and p.month > (select max(month) from public.route_monthly_performance) - interval '12 months'
) perf on true
left join lateral (
  select array_agg(x.name order by x.name) as places
  from public.route_places rp
  join public.places x on x.id = rp.place_id
  where rp.route_id = r.id
) pl on true
where r.path is not null;

create view public.place_map
with (security_invoker = true) as
select
  id as place_id,
  slug,
  name,
  kind,
  extensions.st_y(location::extensions.geometry) as lat,
  extensions.st_x(location::extensions.geometry) as lon
from public.places
where location is not null;

-- Push new status changes to open pages
alter publication supabase_realtime add table public.status_snapshots;
