-- VISION AVAX FOREX: WhatsApp-style audio/video calls and VIP meetings
-- This migration is already applied to the linked production Supabase project.
-- Keep this file in version control so future environments can reproduce the schema.

alter table public.user_profiles
  add column if not exists username text,
  add column if not exists email text,
  add column if not exists avatar_url text,
  add column if not exists is_online boolean not null default false,
  add column if not exists last_seen timestamptz;

update public.user_profiles up
set username = coalesce(nullif(up.username, ''), nullif(up.name, ''), 'Member'),
    avatar_url = coalesce(up.avatar_url, up.profile_photo),
    email = coalesce(up.email, au.email)
from auth.users au
where au.id = up.id
  and (up.username is null or up.username = '' or up.avatar_url is null or up.email is null);

create table if not exists public.calls (
  id uuid primary key default gen_random_uuid(),
  caller_id uuid not null references public.user_profiles(id) on delete cascade,
  callee_id uuid not null references public.user_profiles(id) on delete cascade,
  call_type text not null check (call_type in ('audio','video')),
  status text not null default 'ringing' check (status in ('ringing','active','ended','declined','missed')),
  offer jsonb,
  answer jsonb,
  caller_candidates jsonb not null default '[]'::jsonb,
  callee_candidates jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  constraint calls_distinct_participants check (caller_id <> callee_id),
  constraint calls_candidate_arrays check (jsonb_typeof(caller_candidates) = 'array' and jsonb_typeof(callee_candidates) = 'array')
);
create index if not exists calls_callee_status_created_idx on public.calls (callee_id, status, created_at desc);
create index if not exists calls_participant_history_idx on public.calls (caller_id, callee_id, created_at desc);

create table if not exists public.call_settings (
  id text primary key default 'main' check (id = 'main'),
  bg_gradient_from text not null default '#0d0d1a',
  bg_gradient_to text not null default '#1a0026',
  accent_color text not null default '#FF1493',
  incoming_bg_from text not null default '#0d0d1a',
  incoming_bg_to text not null default '#1a0026',
  ringtone_url text,
  updated_at timestamptz not null default now()
);
insert into public.call_settings (id) values ('main') on conflict (id) do nothing;

create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.user_profiles(id) on delete cascade,
  title text not null default 'VIP Meeting',
  status text not null default 'waiting' check (status in ('waiting','active','ended')),
  participants uuid[] not null default '{}'::uuid[],
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  constraint meetings_title_length check (char_length(title) between 1 and 120)
);
create index if not exists meetings_status_created_idx on public.meetings (status, created_at desc);

create table if not exists public.meeting_permissions (
  user_id uuid primary key references public.user_profiles(id) on delete cascade,
  granted_at timestamptz not null default now()
);

create or replace function public.is_vision_admin()
returns boolean
language sql stable security invoker
set search_path = ''
as $$
  select coalesce((auth.jwt() ->> 'email') = 'visionavaxforex@gmail.com', false)
    or exists (
      select 1 from public.user_profiles up
      where up.id = (select auth.uid()) and up.is_admin = true
    );
$$;
revoke all on function public.is_vision_admin() from public, anon, authenticated;
grant execute on function public.is_vision_admin() to authenticated;

create or replace function public.join_meeting(p_meeting_id uuid)
returns public.meetings
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_meeting public.meetings;
  v_allowed boolean;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  select
    coalesce(up.is_admin, false)
    or coalesce((auth.jwt() ->> 'email') = 'visionavaxforex@gmail.com', false)
    or (coalesce(up.is_vip, false) and (up.vip_expiry is null or up.vip_expiry > now()))
  into v_allowed
  from public.user_profiles up where up.id = v_user_id;
  if not coalesce(v_allowed, false) then
    raise exception 'Active VIP membership is required to join this meeting' using errcode = '42501';
  end if;
  update public.meetings m
  set participants = case when v_user_id = any(m.participants) then m.participants else array_append(m.participants, v_user_id) end,
      status = 'active',
      started_at = coalesce(m.started_at, now())
  where m.id = p_meeting_id and m.status <> 'ended'
  returning m.* into v_meeting;
  if v_meeting.id is null then
    raise exception 'Meeting not found or already ended' using errcode = 'P0002';
  end if;
  return v_meeting;
end;
$$;

create or replace function public.leave_meeting(p_meeting_id uuid)
returns boolean
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  update public.meetings m
  set participants = array_remove(m.participants, v_user_id),
      status = case when cardinality(array_remove(m.participants, v_user_id)) = 0 then 'ended' else m.status end,
      ended_at = case when cardinality(array_remove(m.participants, v_user_id)) = 0 then now() else m.ended_at end
  where m.id = p_meeting_id and v_user_id = any(m.participants);
  return found;
end;
$$;
revoke all on function public.join_meeting(uuid) from public, anon, authenticated;
revoke all on function public.leave_meeting(uuid) from public, anon, authenticated;
grant execute on function public.join_meeting(uuid) to authenticated;
grant execute on function public.leave_meeting(uuid) to authenticated;

alter table public.calls enable row level security;
alter table public.call_settings enable row level security;
alter table public.meetings enable row level security;
alter table public.meeting_permissions enable row level security;

drop policy if exists "call_participants_read" on public.calls;
create policy "call_participants_read" on public.calls for select to authenticated
  using ((select auth.uid()) = caller_id or (select auth.uid()) = callee_id);
drop policy if exists "caller_create_call" on public.calls;
create policy "caller_create_call" on public.calls for insert to authenticated
  with check ((select auth.uid()) = caller_id and caller_id <> callee_id);
drop policy if exists "call_participants_update" on public.calls;
create policy "call_participants_update" on public.calls for update to authenticated
  using ((select auth.uid()) = caller_id or (select auth.uid()) = callee_id)
  with check ((select auth.uid()) = caller_id or (select auth.uid()) = callee_id);

drop policy if exists "authenticated_read_call_settings" on public.call_settings;
create policy "authenticated_read_call_settings" on public.call_settings for select to authenticated using (true);
drop policy if exists "admin_manage_call_settings" on public.call_settings;
create policy "admin_manage_call_settings" on public.call_settings for all to authenticated
  using ((select public.is_vision_admin())) with check ((select public.is_vision_admin()));

drop policy if exists "meeting_members_read" on public.meetings;
create policy "meeting_members_read" on public.meetings for select to authenticated
  using (host_id = (select auth.uid()) or (select auth.uid()) = any(participants));
drop policy if exists "meeting_invitees_read_active" on public.meetings;
create policy "meeting_invitees_read_active" on public.meetings for select to authenticated
  using (status in ('waiting','active'));
drop policy if exists "permitted_users_create_meetings" on public.meetings;
create policy "permitted_users_create_meetings" on public.meetings for insert to authenticated
  with check (
    host_id = (select auth.uid())
    and ((select public.is_vision_admin()) or exists (
      select 1 from public.meeting_permissions mp where mp.user_id = (select auth.uid())
    ))
  );
drop policy if exists "meeting_hosts_update" on public.meetings;
create policy "meeting_hosts_update" on public.meetings for update to authenticated
  using (host_id = (select auth.uid())) with check (host_id = (select auth.uid()));

drop policy if exists "meeting_admin_read_permissions" on public.meeting_permissions;
create policy "meeting_admin_read_permissions" on public.meeting_permissions for select to authenticated
  using ((select public.is_vision_admin()));
drop policy if exists "meeting_admin_manage_permissions" on public.meeting_permissions;
create policy "meeting_admin_manage_permissions" on public.meeting_permissions for all to authenticated
  using ((select public.is_vision_admin())) with check ((select public.is_vision_admin()));

grant select, insert, update on public.calls to authenticated;
grant select, insert, update on public.call_settings to authenticated;
grant select, insert, update on public.meetings to authenticated;
grant select, insert, update, delete on public.meeting_permissions to authenticated;

drop policy if exists "meeting_participants_receive_signaling" on realtime.messages;
create policy "meeting_participants_receive_signaling" on realtime.messages for select to authenticated
  using (
    extension in ('broadcast','presence')
    and exists (
      select 1 from public.meetings m
      where ('meeting:' || m.id::text) = (select realtime.topic())
        and (m.host_id = (select auth.uid()) or (select auth.uid()) = any(m.participants))
    )
  );
drop policy if exists "meeting_participants_send_signaling" on realtime.messages;
create policy "meeting_participants_send_signaling" on realtime.messages for insert to authenticated
  with check (
    extension in ('broadcast','presence')
    and exists (
      select 1 from public.meetings m
      where ('meeting:' || m.id::text) = (select realtime.topic())
        and (m.host_id = (select auth.uid()) or (select auth.uid()) = any(m.participants))
    )
  );
