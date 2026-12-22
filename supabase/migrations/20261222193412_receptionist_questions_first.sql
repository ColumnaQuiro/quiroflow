-- Whether the AI receptionist greets someone new and asks the clinic's
-- qualification questions before giving any price or time.
--
-- Its questions have always waited until the patient's own request was dealt
-- with, because a form before an appointment is where enquiries go quiet. Some
-- clinics work the other way round on purpose: they want to know whether the
-- person lives in the city and who recommended them before they talk about
-- prices or the diary, and had no way to say so. Off for every row, so nothing
-- changes until a clinic turns it on.

alter table public.receptionist_config
  add column if not exists questions_first boolean not null default false;

comment on column public.receptionist_config.questions_first is
  'True: someone who has not been to the clinic is greeted and asked qualification_questions before any price or time is given. False: the questions wait until their own request has been dealt with.';
