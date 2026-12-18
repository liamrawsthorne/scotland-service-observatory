-- Schedules the live status collector. Run once in the SQL editor after deploying the
-- collect-calmac-status Edge Function. Replace the two placeholders first:
--   <project-url>  Project settings > API: https://<ref>.supabase.co
--   <anon-key>     Project settings > API keys > Legacy anon key (public, safe to store here)
-- The function only accepts calls with a valid JWT, and never contacts CalMac more than
-- once every two minutes however often it is called.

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

-- To pause:  select cron.unschedule('collect-calmac-status');
-- Run log:   select * from public.collector_runs order by started_at desc limit 20;
