-- The receptionist answers text messages (US clinics) as it answers WhatsApp,
-- so the next-morning nudge after an offer, and a day it agreed to write on,
-- can now be filed under 'sms' and go back as a text.
alter table public.receptionist_follow_ups drop constraint if exists receptionist_follow_ups_channel_check;
alter table public.receptionist_follow_ups
  add constraint receptionist_follow_ups_channel_check
  check (channel in ('whatsapp', 'app', 'webchat', 'messenger', 'instagram', 'sms'));
