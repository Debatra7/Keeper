-- Analytics scheduling (spec §14.3): daily rollup of yesterday's metrics,
-- retention purge, and weekly backfill refresh via pg_cron when available.
--
-- pg_cron is not available on every Supabase plan — the extension create is
-- wrapped so this migration succeeds either way. When pg_cron is absent, run
-- the same functions through the admin-analytics edge function `run-rollup`
-- action (service role) on any external scheduler (e.g. Vercel Cron).

do $$
declare
  has_cron boolean;
begin
  begin
    create extension if not exists pg_cron;
    has_cron := true;
  exception when others then
    has_cron := false;
    raise notice 'pg_cron unavailable (%); analytics jobs must be scheduled externally', sqlerrm;
  end;

  if not has_cron then
    return;
  end if;

  -- Idempotent (re)schedule: cron.unschedule errors on missing jobs, so guard
  -- each call. Commands are DO blocks — pg_cron runs a single statement/job.
  if exists (select 1 from cron.job where jobname = 'keeper-analytics-daily') then
    perform cron.unschedule('keeper-analytics-daily');
  end if;
  perform cron.schedule(
    'keeper-analytics-daily',
    '15 3 * * *',
    $job$do $inner$ begin
      perform public.keeper_rollup_analytics(current_date - 1);
      perform public.keeper_purge_analytics();
    end $inner$;$job$);

  -- Refresh recent days weekly (covers late-arriving events / first deploys).
  if exists (select 1 from cron.job where jobname = 'keeper-analytics-rollup-backfill') then
    perform cron.unschedule('keeper-analytics-rollup-backfill');
  end if;
  perform cron.schedule(
    'keeper-analytics-rollup-backfill',
    '30 3 * * 0',
    $job$do $inner$ begin
      perform public.keeper_rollup_analytics(current_date - 7);
      perform public.keeper_rollup_analytics(current_date - 8);
      perform public.keeper_rollup_analytics(current_date - 9);
    end $inner$;$job$);
end $$;
