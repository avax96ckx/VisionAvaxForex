-- VISION AVAX FOREX Messenger: private direct messages, presence authorization and notification compatibility.
-- The same schema changes were applied to the linked Supabase project using the migration API.

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  participant_one uuid not null references public.user_profiles(id) on delete cascade,
  participant_two uuid not null references public.user_profiles(id) on delete cascade,
  last_message text,
  last_message_at timestamptz not null default now(),
  participant_one_typing_at timestamptz,
  participant_two_typing_at timestamptz,
  participant_one_hidden boolean not null default false,
  participant_two_hidden boolean not null default false,
  created_at timestamptz not null default now(),
  constraint conversations_distinct_participants check (participant_one <> participant_two),
  constraint conversations_pair_order check (participant_one < participant_two),
  constraint conversations_unique_pair unique (participant_one, participant_two)
);
create index if not exists conversations_participant_one_recent_idx on public.conversations(participant_one,last_message_at desc);
create index if not exists conversations_participant_two_recent_idx on public.conversations(participant_two,last_message_at desc);

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.user_profiles(id) on delete cascade,
  message text,
  media_url text,
  media_type text,
  is_read boolean not null default false,
  is_deleted boolean not null default false,
  reply_to_id uuid references public.direct_messages(id) on delete set null,
  reply_preview text,
  reply_sender text,
  created_at timestamptz not null default now(),
  constraint direct_messages_content_check check (nullif(btrim(coalesce(message,'')), '') is not null or media_url is not null)
);
create index if not exists direct_messages_conversation_created_idx on public.direct_messages(conversation_id,created_at desc);
create index if not exists direct_messages_unread_idx on public.direct_messages(conversation_id,is_read,created_at desc) where is_deleted=false;
create index if not exists direct_messages_sender_created_idx on public.direct_messages(sender_id,created_at desc);

alter table public.conversations enable row level security;
alter table public.direct_messages enable row level security;

drop policy if exists "conversation_participants_select" on public.conversations;
create policy "conversation_participants_select" on public.conversations for select to authenticated
using ((select auth.uid())=participant_one or (select auth.uid())=participant_two);
drop policy if exists "conversation_participant_insert" on public.conversations;
create policy "conversation_participant_insert" on public.conversations for insert to authenticated
with check (participant_one<>participant_two and participant_one<participant_two and ((select auth.uid())=participant_one or (select auth.uid())=participant_two));
drop policy if exists "conversation_participant_update" on public.conversations;
create policy "conversation_participant_update" on public.conversations for update to authenticated
using ((select auth.uid())=participant_one or (select auth.uid())=participant_two)
with check (((select auth.uid())=participant_one or (select auth.uid())=participant_two) and participant_one<participant_two);

drop policy if exists "dm_participants_select" on public.direct_messages;
create policy "dm_participants_select" on public.direct_messages for select to authenticated
using (exists (select 1 from public.conversations c where c.id=conversation_id and ((select auth.uid())=c.participant_one or (select auth.uid())=c.participant_two)));
drop policy if exists "dm_sender_insert" on public.direct_messages;
create policy "dm_sender_insert" on public.direct_messages for insert to authenticated
with check (sender_id=(select auth.uid()) and exists (select 1 from public.conversations c where c.id=conversation_id and ((select auth.uid())=c.participant_one or (select auth.uid())=c.participant_two)));
drop policy if exists "dm_sender_update" on public.direct_messages;
create policy "dm_sender_update" on public.direct_messages for update to authenticated
using (sender_id=(select auth.uid())) with check (sender_id=(select auth.uid()));

grant select,insert,update on public.conversations to authenticated;
grant select,insert,update on public.direct_messages to authenticated;
revoke update on public.conversations from authenticated;
grant update(last_message,last_message_at) on public.conversations to authenticated;
revoke update on public.direct_messages from authenticated;
grant update(is_deleted) on public.direct_messages to authenticated;

create or replace function public.set_conversation_typing(p_conversation_id uuid,p_is_typing boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=auth.uid();
begin
 if v_uid is null then raise exception 'Authentication required' using errcode='28000'; end if;
 update public.conversations c
 set participant_one_typing_at=case when c.participant_one=v_uid then case when p_is_typing then now() else null end else c.participant_one_typing_at end,
     participant_two_typing_at=case when c.participant_two=v_uid then case when p_is_typing then now() else null end else c.participant_two_typing_at end
 where c.id=p_conversation_id and (c.participant_one=v_uid or c.participant_two=v_uid);
 if not found then raise exception 'Conversation not found' using errcode='P0002'; end if;
end $$;

create or replace function public.set_conversation_hidden(p_conversation_id uuid,p_hidden boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=auth.uid();
begin
 if v_uid is null then raise exception 'Authentication required' using errcode='28000'; end if;
 update public.conversations c
 set participant_one_hidden=case when c.participant_one=v_uid then p_hidden else c.participant_one_hidden end,
     participant_two_hidden=case when c.participant_two=v_uid then p_hidden else c.participant_two_hidden end
 where c.id=p_conversation_id and (c.participant_one=v_uid or c.participant_two=v_uid);
 if not found then raise exception 'Conversation not found' using errcode='P0002'; end if;
end $$;

create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=auth.uid(); v_count integer;
begin
 if v_uid is null then raise exception 'Authentication required' using errcode='28000'; end if;
 if not exists(select 1 from public.conversations c where c.id=p_conversation_id and (c.participant_one=v_uid or c.participant_two=v_uid)) then
   raise exception 'Conversation not found' using errcode='P0002';
 end if;
 update public.direct_messages dm set is_read=true
 where dm.conversation_id=p_conversation_id and dm.sender_id<>v_uid and dm.is_read=false and dm.is_deleted=false;
 get diagnostics v_count=row_count;
 return v_count;
end $$;

revoke all on function public.set_conversation_typing(uuid,boolean) from public,anon,authenticated;
revoke all on function public.set_conversation_hidden(uuid,boolean) from public,anon,authenticated;
revoke all on function public.mark_conversation_read(uuid) from public,anon,authenticated;
grant execute on function public.set_conversation_typing(uuid,boolean) to authenticated;
grant execute on function public.set_conversation_hidden(uuid,boolean) to authenticated;
grant execute on function public.mark_conversation_read(uuid) to authenticated;

alter table public.notifications add column if not exists target_user_id uuid references public.user_profiles(id) on delete cascade;
update public.notifications set target_user_id=user_id where target_user_id is null and user_id is not null;
create index if not exists notifications_target_recent_idx on public.notifications(target_user_id,created_at desc);

create or replace function public.sync_notification_recipient_columns()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 new.target_user_id:=coalesce(new.target_user_id,new.user_id);
 new.user_id:=coalesce(new.user_id,new.target_user_id);
 return new;
end $$;
drop trigger if exists sync_notification_recipient_columns on public.notifications;
create trigger sync_notification_recipient_columns before insert or update of user_id,target_user_id
on public.notifications for each row execute function public.sync_notification_recipient_columns();

drop policy if exists "authenticated_select_own_notifications" on public.notifications;
create policy "authenticated_select_own_notifications" on public.notifications for select to authenticated
using (target_user_id=(select auth.uid()) or (target_user_id is null and is_broadcast=true));
drop policy if exists "authenticated_update_own_notification" on public.notifications;
create policy "authenticated_update_own_notification" on public.notifications for update to authenticated
using (target_user_id=(select auth.uid())) with check (target_user_id=(select auth.uid()));
drop policy if exists "authenticated_delete_own_notification" on public.notifications;
create policy "authenticated_delete_own_notification" on public.notifications for delete to authenticated
using (target_user_id=(select auth.uid()));
grant select,update,delete on public.notifications to authenticated;

drop policy if exists "vaf_presence_read_authenticated" on realtime.messages;
create policy "vaf_presence_read_authenticated" on realtime.messages for select to authenticated
using (extension in ('presence') and (select realtime.topic())='vaf:online');
drop policy if exists "vaf_presence_write_authenticated" on realtime.messages;
create policy "vaf_presence_write_authenticated" on realtime.messages for insert to authenticated
with check (extension in ('presence') and (select realtime.topic())='vaf:online');

do $$
begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='direct_messages') then
  execute 'alter publication supabase_realtime add table public.direct_messages';
 end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='conversations') then
  execute 'alter publication supabase_realtime add table public.conversations';
 end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='notifications') then
  execute 'alter publication supabase_realtime add table public.notifications';
 end if;
end $$;
