-- A template somebody from the clinic chose and sent by hand
-- (/api/whatsapp/send) is that person speaking, not an automation.
--
-- Until now it was stored exactly like a reminder or a campaign step: a row
-- with template_name set, which the receptionist reads as "the system wrote
-- this" (autoReplyHeldBack). So a "Sí" to a "proponer_cita" the desk had just
-- sent was answered by the receptionist with two other times, and the desk
-- had to write "no hagas caso al mensaje previo" (10 Dec 2026).
--
-- origin = 'team' marks it, beside 'business_app' (typed on the phone) and
-- 'history' (imported, 20261111184500_whatsapp_business_app_coexistence.sql).

alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_origin_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_origin_check
  check (origin is null or origin = any (array['business_app'::text, 'history'::text, 'team'::text]));
