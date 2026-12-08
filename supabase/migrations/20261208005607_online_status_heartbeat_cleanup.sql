-- Keep the persisted online flag fresh for older parts of the site.
-- Realtime Presence remains the immediate source of truth in Messenger.
create extension if not exists pg_cron with schema pg_catalog;
create index if not exists user_profiles_online_last_seen_idx
  on public.user_profiles(last_seen)
  where is_online = true;
select cron.schedule(
  'vaf-clean-stale-online-status',
  '* * * * *',
  $job$
    update public.user_profiles
    set is_online = false
    where is_online = true
      and (last_seen is null or last_seen < now() - interval '2 minutes');
  $job$
);
