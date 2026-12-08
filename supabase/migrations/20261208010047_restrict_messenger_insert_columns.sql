-- Restrict client-supplied fields when creating a conversation or message.
revoke insert on public.conversations from authenticated;
grant insert (participant_one, participant_two) on public.conversations to authenticated;

revoke insert on public.direct_messages from authenticated;
grant insert (conversation_id, sender_id, message, media_url, media_type, reply_to_id, reply_preview, reply_sender)
on public.direct_messages to authenticated;
