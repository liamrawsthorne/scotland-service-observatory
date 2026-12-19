-- Schedules the live collectors. Run once in the SQL editor after deploying the
-- collect-calmac-status and import-chargewatch Edge Functions. Replace the two placeholders first:
--   <project-url>  Project settings > API: https://<ref>.supabase.co
--   <anon-key>     Project settings > API keys > Legacy anon key (public, safe to store here)
-- The functions only accept calls with a valid JWT. However often they're called, the
-- CalMac collector contacts CalMac at most once every two minutes, and the Chargewatch
-- import fetches at most once every five.

select vault.create_secret('<project-url>', 'project_url', 'Base URL for calling Edge Functions from pg_cron');
select vault.create_secret('<anon-key>', 'anon_key', 'Public anon key used by pg_cron to call Edge Functions');

select cron.schedule(
  'collect-calmac-status',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/collect-calmac-status',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'anon_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);

-- Chargewatch publishes every 15 minutes; import a few minutes after each.
select cron.schedule(
  'import-chargewatch',
  '7,22,37,52 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/import-chargewatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'anon_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);

-- To pause:  select cron.unschedule('collect-calmac-status');  or 'import-chargewatch'
-- Run log:   select * from public.collector_runs order by started_at desc limit 20;
