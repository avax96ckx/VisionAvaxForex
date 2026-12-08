-- Allow only the two participants in a conversation to use its private typing broadcast channel.
drop policy if exists "dm_private_channel_read" on realtime.messages;
create policy "dm_private_channel_read" on realtime.messages for select to authenticated
using (
 extension in ('broadcast')
 and split_part((select realtime.topic()),':',1)='dm'
 and exists (
  select 1 from public.conversations c
  where c.id::text=split_part((select realtime.topic()),':',2)
    and ((select auth.uid())=c.participant_one or (select auth.uid())=c.participant_two)
 )
);
drop policy if exists "dm_private_channel_write" on realtime.messages;
create policy "dm_private_channel_write" on realtime.messages for insert to authenticated
with check (
 extension in ('broadcast')
 and split_part((select realtime.topic()),':',1)='dm'
 and exists (
  select 1 from public.conversations c
  where c.id::text=split_part((select realtime.topic()),':',2)
    and ((select auth.uid())=c.participant_one or (select auth.uid())=c.participant_two)
 )
);
