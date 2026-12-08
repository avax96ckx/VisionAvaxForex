-- This trigger function is invoked by PostgreSQL triggers only; clients must not call it directly.
revoke all on function public.sync_notification_recipient_columns() from public, anon, authenticated;
