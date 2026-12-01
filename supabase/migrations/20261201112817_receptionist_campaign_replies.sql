-- A reply to a campaign (a segment rule's WhatsApp that is not a recall) goes
-- to a person: the receptionist knows nothing of what a campaign offers, and
-- on 1 Dec 2026 it priced a Christmas gift check at 50 € (answeringCampaign in
-- utils/receptionistFollowThrough.ts). Recorded as its own outcome, like a
-- voice note, so the Informe tab can tell it from a reply that failed.
alter table public.receptionist_reply_traces drop constraint receptionist_reply_traces_outcome_check;
alter table public.receptionist_reply_traces add constraint receptionist_reply_traces_outcome_check check (outcome in (
  'sent',
  'drafted',
  'held_person',
  'held_diary',
  'held_limit',
  'held_past_time',
  'superseded',
  'no_reply',
  'refused',
  'send_failed',
  'voice_note',
  'minor',
  'campaign'          -- a reply to a campaign: the fixed answer, and a person
));
