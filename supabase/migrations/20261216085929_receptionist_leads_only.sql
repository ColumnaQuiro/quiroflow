-- Whether the AI receptionist also answers the clinic's patients, or only
-- leads (people who are not patients yet).
--
-- A clinic coming from an agency's receptionist (AutoChiro's "Lisa") is used
-- to one that talks to new enquiries and leaves its existing patients to the
-- front desk. Until now QuiroFlow's answered both, with no way to say no to
-- the second. Off here means the tick never drafts or sends for a patient's
-- conversation; a person can still press "Draft a reply" in the Inbox.
--
-- Default true: every clinic keeps what it has today.
alter table public.receptionist_config
  add column if not exists answers_patients boolean not null default true;

comment on column public.receptionist_config.answers_patients is
  'false = the receptionist answers leads only; patients'' messages are left to the team.';
