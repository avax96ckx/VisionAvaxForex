-- Tighten chat field-level permissions and keep legacy/new notification recipient columns synchronized.
create or replace function public.sync_notification_recipient_columns()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 new.target_user_id:=coalesce(new.target_user_id,new.user_id);
 new.user_id:=coalesce(new.user_id,new.target_user_id);
 return new;
end $$;
drop trigger if exists sync_notification_recipient_columns on public.notifications;
create trigger sync_notification_recipient_columns
before insert or update of user_id,target_user_id on public.notifications
for each row execute function public.sync_notification_recipient_columns();

revoke update on public.conversations from authenticated;
grant update(last_message,last_message_at) on public.conversations to authenticated;
revoke update on public.direct_messages from authenticated;
grant update(is_deleted) on public.direct_messages to authenticated;
