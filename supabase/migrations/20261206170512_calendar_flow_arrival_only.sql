-- Calendar: a visit has ONE optional step, the arrival, as in PracticeHub
-- (pending -> arrived -> processed). Decided 6 Dec 2026.
--
-- The "En consulta" (withp) and "Pasa a cobro" (checkout) steps are gone from
-- the app: no switch, no button moves a visit there any more, and a visit that
-- still carries flow_with_practitioner_at / flow_checkout_at reads as "arrived"
-- (utils/appointmentStage.ts). Those columns and every timestamp already in
-- them stay: Informes > Flujo de pacientes and the attendance certificate still
-- read them for the visits that were marked that way.
--
-- What this changes is data only: the two retired steps are taken out of every
-- clinic's accounts.calendar_flow_steps, keeping 'arrived' where a clinic had
-- it. The column's default becomes the arrival alone, so a new clinic starts
-- where an existing one now is.
--
-- The check constraint is deliberately NOT narrowed. Between this merge and the
-- next release production runs the code that is live now, whose settings gear
-- still saves 'withp' / 'checkout'; a narrower constraint would make that save
-- fail. The new code ignores both values whatever the row holds.
--
-- No auth.uid() here, so accounts_guard_settings and the read-only guard let
-- the update through, as they do for the service role. Written as one plain
-- statement: `supabase db reset` runs migrations outside a transaction.

alter table public.accounts
  alter column calendar_flow_steps set default array['arrived']::text[];

update public.accounts
set calendar_flow_steps = array(
  select s from unnest(calendar_flow_steps) as s where s = 'arrived'
)
where calendar_flow_steps && array['withp', 'checkout']::text[];
