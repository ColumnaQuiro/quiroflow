-- The message a WhatsApp message answers, as the sender quoted it (swipe or
-- "Responder" on the phone, "Responder" in the app's Inbox): the wamid of the
-- quoted message, which is what WhatsApp's own `context.id` carries. The Inbox
-- draws the quoted words above the reply.
--
-- The wamid rather than a foreign key to the row: a patient can quote a
-- message QuiroFlow never stored (sent before the number was connected).
alter table public.whatsapp_messages add column if not exists reply_to_wamid text;

comment on column public.whatsapp_messages.reply_to_wamid is
  'wamid of the message this one quotes (WhatsApp context.id); null when it quotes none.';
