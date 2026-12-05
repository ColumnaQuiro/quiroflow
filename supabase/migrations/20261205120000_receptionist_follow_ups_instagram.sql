-- The receptionist answers leads on Instagram by itself from 5 Dec 2026
-- (AUTO_SEND_CHANNELS in server/utils/receptionistDraft.ts). The next-morning
-- nudge after an offer goes back on the channel they last wrote on, so a
-- follow-up can now be filed under 'instagram' as well.
alter table public.receptionist_follow_ups drop constraint if exists receptionist_follow_ups_channel_check;
alter table public.receptionist_follow_ups
  add constraint receptionist_follow_ups_channel_check
  check (channel in ('whatsapp', 'app', 'webchat', 'messenger', 'instagram'));
