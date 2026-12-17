-- A patient's channel for automatic confirmations and reminders now decides
-- what they get (utils/channels.ts, server/utils/appointmentNotifications.ts).
-- Its default was 'sms', which QuiroFlow has never sent, so every patient
-- nobody had touched showed "SMS" while being sent WhatsApp. New patients
-- start on WhatsApp.
--
-- Existing 'sms' rows are left as they are and read as WhatsApp by the code.
-- Rewriting them (~22,000 in Dec 2026) would fire one patient.updated webhook
-- and one audit entry per patient for nothing anyone could see. 'sms' stays
-- allowed by the check, so a release from before this one, and the
-- importers, keep saving.
alter table public.patients alter column reminder_channel set default 'whatsapp';
alter table public.patients alter column confirmation_channel set default 'whatsapp';
