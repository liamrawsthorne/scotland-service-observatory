# Scotland ferry reliability

Live CalMac ferry status on a map, checked every five minutes, alongside a year of published reliability for every island.

CalMac shows what's happening right now, and publishes reliability once a month as a PDF per island. Nobody keeps the history in between, or lets you compare islands side by side. This project does both, starting with ferries and built to take trains and EV chargers next.

## What it does

- **Live map:** every CalMac passenger route, drawn from CalMac's own route lines. Normal routes stay slate; routes with "be aware" notices are amber; disrupted routes are red and dashed, so the map reads without colour too.
- **Routes right now:** disruptions and be-aware routes listed first, with CalMac's notice titles. Each route shows the share of its scheduled sailings that ran over the last 12 published months.
- **Route detail:** current notices, when this status was first recorded, 12-month reliability and punctuality, and a month-by-month chart.
- **Island heatmap:** reliability for each island or area, month by month, worst islands first. Hover or focus a cell for sailings scheduled and cancelled; switch to a table for the exact figures.
- **Updates itself:** new status changes arrive in open pages through Supabase Realtime.
- **Light and dark themes**, keyboard navigation and a table view for the heatmap.

## How it runs

```
CalMac status feed ──▶ Edge Function (every 5 min, pg_cron) ──▶ status_snapshots (only when a route changes)
                                                             └─▶ collector_runs (every check, so gaps show)
CalMac island packs (monthly PDFs) ──▶ scripts/calmac_monthly.py ──▶ route_monthly_performance
Postgres views (route_map, place_monthly_reliability) ──▶ web/ (static site on GitHub Pages)
```

- **Database:** Supabase Postgres with PostGIS. Every table has row-level security with public read only; the site uses the publishable key and can't write.
- **Live status:** `supabase/functions/collect-calmac-status` reads the same feed as [CalMac's service status page](https://www.calmac.co.uk/en-gb/service-status/). It saves a row only when a route's status or notices change, and logs every check in `collector_runs`. It never contacts CalMac more than once every two minutes. The feed is undocumented, so if CalMac changes it the run log will show failures.
- **Monthly figures:** `scripts/calmac_monthly.py` downloads that month's [island performance packs](https://corporate.calmac.co.uk/en-gb/about-us/performance-reports/island-performance/), reads each route's summary table and writes `data/calmac_route_months.csv` plus an upsert in `data/calmac_route_months.sql`. Reliability is CalMac's own figure: sailings that ran (excluding extra sailings) divided by sailings scheduled.
- **Route matching:** the live feed and the monthly packs don't always split routes the same way. Uig–Tarbert and Uig–Lochmaddy, for example, are reported together as Uig–Tarbert/Lochmaddy. `route_reporting_links` connects them, and the route panel says when figures cover a combined route.

## Data notes

- Monthly figures cover December 2025 to November 2026 for the 21 routes in CalMac's 12 island packs. Skye, Raasay, the Small Isles, Gigha, Lismore, Kerrera and Kilcreggan have live status but no monthly figures in the packs.
- Status history starts on 18 December 2026. "Recorded since" on a route is when the collector first saw that status, not necessarily when it began.
- CalMac's published reliability for Fionnphort–Iona is slightly higher than the simple formula in five months; the site shows CalMac's figure.

## Setup

1. **Supabase:** create a project in the London region. Run the files in `supabase/migrations/` in order, then `supabase/seed.sql`.
2. **Monthly figures:** `python3 scripts/calmac_monthly.py` (needs `pdftotext` from poppler-utils), then run `data/calmac_route_months.sql` in the SQL editor.
3. **Collector:** deploy `supabase/functions/collect-calmac-status` (`supabase functions deploy collect-calmac-status`), then run `supabase/cron.sql` with your project URL and anon key filled in.
4. **Site:** put the project URL and publishable key in `web/config.js`. Both are meant to be public; never use the secret key there.
5. **Pages:** Settings > Pages > Build and deployment > Source: GitHub Actions. Push to `main` and the workflow publishes `web/`.

## Run it locally

```
cd web && python3 -m http.server     # then open http://localhost:8000
```

## Credits

Live status and monthly figures from CalMac. Map tiles © OpenStreetMap contributors.
