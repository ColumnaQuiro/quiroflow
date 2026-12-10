-- Who an earlier time offered for a first visit is with.
--
-- A first visit has no practitioner of its own until the patient has been
-- seen, so bringing it forward may change who it is with (decided 10 Dec
-- 2026): the sweep in server/utils/earlierVisitOffers.ts now offers the
-- earliest free time with anyone who does the visit's type, the visit's own
-- practitioner first at an equal time. That time may be with someone else,
-- so the offer has to say whom: "Sí, adelantar" moves the visit to them, and
-- a time on offer blocks only that practitioner's diary for other offers.
--
-- Null on offers made before this column existed, and whenever nothing is on
-- offer; read as the visit's own practitioner then. Set null if the team
-- member is removed: the offer then falls back to the visit's practitioner,
-- and save_appointment_if_free still checks the time is free on acceptance.
--
-- compat-ok: the only foreign key between earlier_visit_offers and team_members,
-- so no direct embed between them can become ambiguous; the embeds the check
-- lists are other tables' team_members(...) (appointments, mostly). Nor does it
-- make earlier_visit_offers a junction between appointments and team_members:
-- PostgREST reads one only when the key columns are part of the primary key, and
-- this table's is id -- as for waitlist_entries, visit_notes and eight others
-- that already reference both, under which those embeds work today.
--
-- Added column only: earlier_visit_offers already has its grants, RLS, the
-- two-factor policy and the read-only guard (20261110194512).
alter table public.earlier_visit_offers
  add column offered_practitioner_id uuid references public.team_members(id) on delete set null;

comment on column public.earlier_visit_offers.offered_practitioner_id is
  'Who the time on offer is with: the visit''s own practitioner or whoever of the team was free first. Null = the visit''s own practitioner (offers made before this column).';
