-- Refresh the inbox preview and unhide the recipient's chat when a new message arrives.
create or replace function public.refresh_conversation_after_message()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_preview text;
begin
  v_preview := coalesce(
    nullif(btrim(new.message), ''),
    case
      when new.media_type = 'audio' then '🎤 Voice note'
      when new.media_type = 'video' then '🎥 Video'
      when new.media_type = 'multi' then '📎 Media attachments'
      else '📎 Media'
    end
  );
  update public.conversations c
  set last_message = v_preview,
      last_message_at = coalesce(new.created_at, now()),
      participant_one_hidden = case when c.participant_one = new.sender_id then c.participant_one_hidden else false end,
      participant_two_hidden = case when c.participant_two = new.sender_id then c.participant_two_hidden else false end
  where c.id = new.conversation_id
    and (c.participant_one = new.sender_id or c.participant_two = new.sender_id);
  return new;
end;
$$;
drop trigger if exists refresh_conversation_after_message on public.direct_messages;
create trigger refresh_conversation_after_message
after insert on public.direct_messages
for each row execute function public.refresh_conversation_after_message();
revoke all on function public.refresh_conversation_after_message() from public, anon, authenticated;
