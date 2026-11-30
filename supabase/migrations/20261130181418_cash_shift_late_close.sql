-- Closing a day's cash after the day is over.
--
-- A shift nobody closed is ended by the next screen that opens the cash
-- (useCashClose / mobile/pages/cash.vue ensureTodayShift), so that today's
-- can start. That ending is not a close: nobody counted the drawer, nobody
-- wrote a note. Until now it also stamped closed_by with whoever happened to
-- open the screen next, so the record said "closed by Sofía, Thursday 09:10"
-- about a Wednesday nobody closed.
--
-- late_closed_at / late_closed_by record the real close when it comes later:
-- someone opens Wednesday from the calendar's list, processes what was left,
-- counts the cash and closes it. counted_cash_cents, expected_cash_cents and
-- note are written then, as on a close the same day. A day can also be closed
-- late when no shift was ever opened for it (nobody opened the cash screen at
-- all): the close inserts that day's shift, already ended.
--
-- Read by utils/calendarList listDayCloseState ("Cerrado tarde · jue 09:10").
-- The table is already audited (trg_audit_cash_shifts) and RLS'd; the update
-- policy (payments_allocate) covers the new columns.

-- compat-ok: cash_shifts already has two foreign keys to team_members
-- (opened_by, closed_by), so an embed of team_members from cash_shifts was
-- already ambiguous before this one, and nothing makes one (who opened a
-- shift is read with its own query). The embeds the check lists are from
-- appointments and other tables, which this does not touch.
alter table public.cash_shifts
  add column late_closed_at timestamptz,
  add column late_closed_by uuid references public.team_members(id) on delete set null;

comment on column public.cash_shifts.late_closed_at is
  'When the day was closed after it ended (counted and noted then). Null for a close made the same day, and for a day still not closed.';
comment on column public.cash_shifts.late_closed_by is
  'Who closed the day late.';

-- The rollover's misattribution, undone: an auto-ended shift was closed by
-- nobody. Its note is the rollover's own text, so these rows are exactly the
-- ones it wrote (a shift with a note of its own kept that note and cannot be
-- told apart; it stays as it is).
update public.cash_shifts
set closed_by = null
where note = 'Auto-closed at day rollover'
  and closed_by is not null;
