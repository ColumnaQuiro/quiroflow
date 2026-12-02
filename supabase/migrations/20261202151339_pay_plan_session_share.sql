-- Pay plans: a % of the value of the sessions a person performed in the
-- month (utils/payPlan.ts, "sessions").
--
-- payments_pct pays on money as it comes in: a bono counts in full in the
-- month it is paid, to the patient's usual practitioner, and a session spent
-- from a bono bought in PracticeHub, or paid with credit on account, never
-- counts at all. A clinic that pays "half of every session you do" needs the
-- opposite: each attended visit, to whoever did it (so cover during holidays
-- or sick leave is paid to the person who covered), at what that visit was
-- worth -- the bono session's share of the bono, else its invoice
-- (utils/visitValue.ts, the rule the reports already use).
--
-- RLS, two-factor and the owners-only policies are already on the table.
alter table public.pay_plans
  add column sessions_pct numeric(5, 2) not null default 0
  check (sessions_pct between 0 and 100);
