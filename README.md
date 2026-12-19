# Scotland Service Observatory

How reliable Scotland's public services really are, live and over time. Two services so far:

- **Ferries:** live CalMac status on a map, checked every five minutes, alongside every month of published reliability since November 2023.
- **Chargers:** live status of ChargePlace Scotland's public electric vehicle chargers, updated every 15 minutes, beside the uptime ChargePlace Scotland has published for each council area since October 2022.

Operators show what's happening right now and publish their own reliability figures once a month. Nobody keeps the history in between, compares places side by side, or checks the published figures against what the live data shows. This project does all three.

Live site: https://liamrawsthorne.github.io/scotland-service-observatory/ (chargers: `#chargers`)

## Ferries

- **Live map:** every CalMac passenger route, drawn from CalMac's own route lines. Normal routes stay slate; routes with "be aware" notices are amber; disrupted routes are red and dashed, so the map reads without colour too.
- **Routes right now:** disruptions and be-aware routes listed first, with CalMac's notice titles. Each route shows the share of its scheduled sailings that ran over the last 12 published months.
- **Route detail:** current notices, when this status was first recorded, 12-month reliability and punctuality against the 12 months before, and a chart of every month since November 2023.
- **Island heatmap:** reliability for each island or area, month by month, worst islands first. Switch between the last 12 months (with the change on the year before) and everything since November 2023. Hover or focus a cell for sailings scheduled and cancelled; switch to a table for the exact figures.
- **Updates itself:** new status changes arrive in open pages through Supabase Realtime.

## Chargers

- **Live map:** every ChargePlace Scotland site, coloured by its worst charger. Sites with every charger working are small slate dots; some not working are amber; out of order are red; no signal is a grey ring. Sites that have gone quiet are hidden unless you ask for them.
- **Chargers right now:** how many chargers are fully working, with a socket down, out of order or silent, and the share of socket time the live feed has shown working next to the uptime ChargePlace Scotland published for its latest month.
- **Lists and search:** sites out of order, partly working and with no signal, grouped and sorted by council area. Search by town, street or council, show rapid chargers only, or include the ones that have gone quiet.
- **Site detail:** each charger's state, power, plugs and sockets, how long it has been that way, how much of the time it has worked since watching began, ChargePlace Scotland's own rating for it, and a link to its full history on [Chargewatch](https://liamrawsthorne.github.io/chargewatch/).
- **Council heatmap:** published uptime for every council area, every month since October 2022, worst areas first by what the live feed shows. Months where most areas repeat the month before exactly are hatched, and the columns on the right put the latest published month beside the share of time seen working and with no signal.
- **Links to a site:** `#chargers/<site id>` opens a site's panel.

Both modes have light and dark themes, keyboard navigation and a table view for each heatmap.

## How it runs

```
CalMac status feed ──▶ Edge Function (every 5 min, pg_cron) ──▶ status_snapshots (only when a route changes)
                                                             └─▶ collector_runs (every check, so gaps show)
CalMac monthly PDFs ──▶ scripts/calmac_monthly.py ──▶ data/calmac_route_months.csv (weekly GitHub Action commits it)
                                                    └─▶ Edge Function import-performance ──▶ route_monthly_performance
Chargewatch state-7d.json ──▶ Edge Function import-chargewatch (every 15 min, pg_cron) ──▶ charge_sites (current state)
                                                                                   ├─▶ charge_site_changes (when a site's state changes)
                                                                                   ├─▶ charging_network_snapshots, council_charging_stats
                                                                                   └─▶ network_monthly_uptime, council_monthly_uptime (when a month is added)
Postgres views (route_map, place_monthly_reliability, charge_site_map, council_charging) ──▶ web/ (static site on GitHub Pages)
```

- **Database:** Supabase Postgres with PostGIS. Every table has row-level security with public read only; the site uses the publishable key and can't write.
- **Live status:** `supabase/functions/collect-calmac-status` reads the same feed as [CalMac's service status page](https://www.calmac.co.uk/en-gb/service-status/). It saves a row only when a route's status or notices change, and logs every check in `collector_runs`. It never contacts CalMac more than once every two minutes. The feed is undocumented, so if CalMac changes it the run log will show failures.
- **Monthly figures:** `scripts/calmac_monthly.py` reads CalMac's [island performance packs](https://corporate.calmac.co.uk/en-gb/about-us/performance-reports/island-performance/) and the archived [route performance reports](https://corporate.calmac.co.uk/en-gb/about-us/performance-reports/route-performance/), and merges them into `data/calmac_route_months.csv`, newest report winning. Every Monday the **Import monthly figures** workflow runs it, commits any change, and calls the `import-performance` Edge Function with that commit, which loads the CSV into Supabase. No secrets are involved.
- **Reliability:** each month keeps CalMac's own published percentage. Totals across months, routes or islands are worked out from the sailing counts: sailings that ran (excluding extra sailings) divided by sailings scheduled.
- **Chargers:** [Chargewatch](https://github.com/liamrawsthorne/chargewatch) reads ChargePlace Scotland's OCPI feed, which operators must publish under the Public Charge Point Regulations 2023, keeps every socket's status history and publishes a state file every 15 minutes. `supabase/functions/import-chargewatch` loads that file: it updates only the sites that changed, logs each site state change, stores the network and council figures, and loads ChargePlace Scotland's monthly uptime when Chargewatch has a newer month. While the operator's feed is down it keeps the last known status.
- **Route matching:** the live feed and the monthly packs don't always split routes the same way. Uig–Tarbert and Uig–Lochmaddy, for example, are reported together as Uig–Tarbert/Lochmaddy. `route_reporting_links` connects them, and the route panel says when figures cover a combined route.

## Data notes

- Monthly figures run from November 2023 to November 2026: 995 route-months across 29 routes. Route reports cover November 2023 to July 2026; since September 2026 CalMac publishes island packs instead, which leave out Skye, Raasay, the Small Isles, Gigha, Lismore, Kerrera and Kilcreggan, so those routes stop at July 2026.
- Where the route reports and the newer island packs overlap (December 2025 to July 2026), every figure matches.
- Winter Tarbert–Lochranza sailings are reported separately and shown under the live Claonaig–Lochranza route.
- Status history starts on 18 December 2026. "Recorded since" on a route is when the collector first saw that status, not necessarily when it began.
- In 20 of 995 months CalMac's published reliability differs from the simple formula, most often for Fionnphort–Iona; the monthly cells show CalMac's figure.
- Charger states follow Chargewatch: a charger is fully working when every socket works, has a socket down when only some do, is out of order when none work and at least one says so, and has no signal when none report anything. One whose sockets have all said "unknown" for 30 days or more has gone quiet; most have moved to another network as ChargePlace Scotland closes, and they're left out of every figure.
- ChargePlace Scotland's uptime doesn't count a lost connection as a fault, so its figures sit close to the feed's working share plus its no-signal share. The published figures are for the latest month; the feed's are for the time Chargewatch has been running, so the two never cover exactly the same period.
- No monthly summary was published for June or September 2025. From January 2025 the summaries came in a new format, and Scotland's published uptime rose from 98.1% to 99.6% in one month.
- Charger site history here starts on 19 December 2026.

## Setup

1. **Supabase:** create a project in the London region. Run the files in `supabase/migrations/` in order, then `supabase/seed.sql`.
2. **Functions:** deploy the three Edge Functions (`supabase functions deploy collect-calmac-status`, `import-performance` and `import-chargewatch`), then run `supabase/cron.sql` with your project URL and anon key filled in.
3. **Monthly figures:** run the **Import monthly figures** workflow from the Actions tab, or locally `python3 scripts/calmac_monthly.py` (needs `pdftotext` from poppler-utils) and then `data/calmac_route_months.sql` in the SQL editor. To rebuild the history from scratch: `python3 scripts/calmac_monthly.py --fresh --routes "October 2024,October 2025,July 2026"`.
4. **Site:** put the project URL and publishable key in `web/config.js`. Both are meant to be public; never use the secret key there.
5. **Pages:** Settings > Pages > Build and deployment > Source: GitHub Actions. Push to `main` and the workflow publishes `web/`.

## Run it locally

```
cd web && python3 -m http.server     # then open http://localhost:8000
```

## Credits

Ferry status and monthly figures from CalMac. Charger status from ChargePlace Scotland's open data feed via Chargewatch; monthly uptime from ChargePlace Scotland's performance summaries. Map tiles © OpenStreetMap contributors.
