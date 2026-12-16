-- When the person actually sent an inbound WhatsApp message, from Meta's own
-- timestamp, beside created_at (when it reached us).
--
-- The two are seconds apart, except when a number has just been connected:
-- WhatsApp then delivers everything that waited during the re-registration in
-- one burst, some of it days old, and every row was stored as written "now".
-- On 16 Dec 2026 a clinic's receptionist was switched on an hour after its
-- number connected and answered sixteen of those conversations at once --
-- condolences, a July date, an emoji -- as if each had just arrived. With
-- sent_at the receptionist can tell a late delivery from a new message
-- (deliveredLate, utils/receptionistAutoReply.ts) and leave it to a person.
--
-- Null for rows stored before this column and for outbound ones.
alter table public.whatsapp_messages
  add column if not exists sent_at timestamptz;

comment on column public.whatsapp_messages.sent_at is
  'Inbound: when the sender sent it (Meta''s timestamp). created_at is when it reached QuiroFlow.';
