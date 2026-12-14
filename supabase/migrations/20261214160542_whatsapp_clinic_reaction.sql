-- The clinic's own WhatsApp reaction to a message, beside the contact's
-- (contact_reaction, 20261019130053_whatsapp_reaction_on_the_message.sql).
--
-- Two ways it is set, both onto the reacted-to row, matched on its wamid:
--   - from QuiroFlow: /api/whatsapp/react sends the reaction through the
--     Cloud API and records it here;
--   - from the WhatsApp Business app on the phone (Coexistence): the
--     smb_message_echoes webhook carries it, and storeBusinessAppEcho used to
--     drop it because there was nowhere to put it -- so a reaction made on
--     the phone never showed in the Inbox.
-- An empty emoji takes it back, exactly as on WhatsApp. No new table, no
-- patient_id.
alter table public.whatsapp_messages add column if not exists clinic_reaction text;
comment on column public.whatsapp_messages.clinic_reaction is
  'The emoji the clinic reacted to this message with on WhatsApp (from QuiroFlow or the Business app); null when none, or taken back.';
