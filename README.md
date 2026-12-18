# Scotland ferry reliability

Live CalMac ferry status on a map, checked every five minutes, alongside every month of published reliability since November 2023.

CalMac shows what's happening right now, and publishes reliability once a month as a PDF per island. Nobody keeps the history in between, or lets you compare islands side by side. This project does both, starting with ferries and built to take trains and EV chargers next.

## What it does

- **Live map:** every CalMac passenger route, drawn from CalMac's own route lines. Normal routes stay slate; routes with "be aware" notices are amber; disrupted routes are red and dashed, so the map reads without colour too.
- **Routes right now:** disruptions and be-aware routes listed first, with CalMac's notice titles. Each route shows the share of its scheduled sailings that ran over the last 12 published months.
- **Route detail:** current notices, when this status was first recorded, 12-month reliability and punctuality against the 12 months before, and a chart of every month since November 2023.
- **Island heatmap:** reliability for each island or area, month by month, worst islands first. Switch between the last 12 months (with the change on the year before) and everything since November 2023. Hover or focus a cell for sailings scheduled and cancelled; switch to a table for the exact figures.
- **Updates itself:** new status changes arrive in open pages through Supabase Realtime.
- **Light and dark themes**, keyboard navigation and a table view for the heatmap.

## How it runs

```
CalMac status feed ──▶ Edge Function (every 5 min, pg_cron) ──▶ status_snapshots (only when a route changes)
                                                             └─▶ collector_runs (every check, so gaps show)
CalMac monthly PDFs ──▶ scripts/calmac_monthly.py ──▶ data/calmac_route_months.csv (weekly GitHub Action commits it)
                                                    └─▶ Edge Function import-performance ──▶ route_monthly_performance
Postgres views (route_map, place_monthly_reliability) ──▶ web/ (static site on GitHub Pages)
```

- **Database:** Supabase Postgres with PostGIS. Every table has row-level security with public read only; the site uses the publishable key and can't write.
- **Live status:** `supabase/functions/collect-calmac-status` reads the same feed as [CalMac's service status page](https://www.calmac.co.uk/en-gb/service-status/). It saves a row only when a route's status or notices change, and logs every check in `collector_runs`. It never contacts CalMac more than once every two minutes. The feed is undocumented, so if CalMac changes it the run log will show failures.
- **Monthly figures:** `scripts/calmac_monthly.py` reads CalMac's [island performance packs](https://corporate.calmac.co.uk/en-gb/about-us/performance-reports/island-performance/) and the archived [route performance reports](https://corporate.calmac.co.uk/en-gb/about-us/performance-reports/route-performance/), and merges them into `data/calmac_route_months.csv`, newest report winning. Every Monday the **Import monthly figures** workflow runs it, commits any change, and calls the `import-performance` Edge Function with that commit, which loads the CSV into Supabase. No secrets are involved.
- **Reliability:** each month keeps CalMac's own published percentage. Totals across months, routes or islands are worked out from the sailing counts: sailings that ran (excluding extra sailings) divided by sailings scheduled.
- **Route matching:** the live feed and the monthly packs don't always split routes the same way. Uig–Tarbert and Uig–Lochmaddy, for example, are reported together as Uig–Tarbert/Lochmaddy. `route_reporting_links` connects them, and the route panel says when figures cover a combined route.

## Data notes

- Monthly figures run from November 2023 to November 2026: 995 route-months across 29 routes. Route reports cover November 2023 to July 2026; since September 2026 CalMac publishes island packs instead, which leave out Skye, Raasay, the Small Isles, Gigha, Lismore, Kerrera and Kilcreggan, so those routes stop at July 2026.
- Where the route reports and the newer island packs overlap (December 2025 to July 2026), every figure matches.
- Winter Tarbert–Lochranza sailings are reported separately and shown under the live Claonaig–Lochranza route.
- Status history starts on 18 December 2026. "Recorded since" on a route is when the collector first saw that status, not necessarily when it began.
- In 20 of 995 months CalMac's published reliability differs from the simple formula, most often for Fionnphort–Iona; the monthly cells show CalMac's figure.

## Setup

1. **Supabase:** create a project in the London region. Run the files in `supabase/migrations/` in order, then `supabase/seed.sql`.
2. **Functions:** deploy both Edge Functions (`supabase functions deploy collect-calmac-status` and `supabase functions deploy import-performance`), then run `supabase/cron.sql` with your project URL and anon key filled in.
3. **Monthly figures:** run the **Import monthly figures** workflow from the Actions tab, or locally `python3 scripts/calmac_monthly.py` (needs `pdftotext` from poppler-utils) and then `data/calmac_route_months.sql` in the SQL editor. To rebuild the history from scratch: `python3 scripts/calmac_monthly.py --fresh --routes "October 2024,October 2025,July 2026"`.
4. **Site:** put the project URL and publishable key in `web/config.js`. Both are meant to be public; never use the secret key there.
5. **Pages:** Settings > Pages > Build and deployment > Source: GitHub Actions. Push to `main` and the workflow publishes `web/`.

## Run it locally

```
cd web && python3 -m http.server     # then open http://localhost:8000
```

## Credits

Live status and monthly figures from CalMac. Map tiles © OpenStreetMap contributors.
