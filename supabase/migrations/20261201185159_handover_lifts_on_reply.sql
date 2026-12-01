-- Whether a handover is only waiting for the patient to answer.
--
-- A conversation handed to a person keeps the receptionist quiet until
-- somebody from the clinic writes (inbox_reply_drafts.handed_over_at,
-- patientReplyDraft.ts). That is right for what a person must decide -- a
-- worsening symptom, a complaint, a refund -- and wrong for a handover the
-- receptionist raised only because the patient had not answered yet: "¿Te
-- quito la cita del miércoles?" left unanswered goes to a person the day
-- before; the patient then wrote "ponme el jueves a las 17:15, que tengo la
-- espalda fatal" and waited three and a half hours for a person, by which time
-- 17:15 was gone (1 Dec 2026). Across 21 Nov - 1 Dec, in 32 of 99 handovers the
-- patient wrote again before anyone from the clinic did.
--
-- True for those handovers: unanswered cancel and change questions
-- (receptionistPendingCancel.ts), a promise a colleague is told to keep, and a
-- reply held for offering a time already gone. Once the patient writes again
-- the receptionist answers them as usual. Everything else stays a person's.
alter table public.inbox_reply_drafts
  add column if not exists handover_lifts_on_reply boolean not null default false;

comment on column public.inbox_reply_drafts.handover_lifts_on_reply is
  'The handover only waited for the patient to answer: the receptionist answers again once they write (patientReplyDraft.ts).';
