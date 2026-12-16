-- Removing a top-up payment left its credit behind, and the balance with it.
--
-- Adding credit writes two rows for one set of euros: the payment (the money
-- arrived) and an account_credits row naming it in payment_id (what the
-- patient can still direct). The balance counts the payment and skips a
-- credit row that names one, so the euros are counted once
-- (20260916160000, 20260923094340).
--
-- That link was `on delete set null`. "Remove payment" on a top-up deleted the
-- payment and only unhooked the credit row, which from then on had no
-- payment_id and so counted on its own: the balance did not move at all, the
-- credit still showed, and the row had no payment left to offer "Remove" on.
-- A clinic removed a 70 EUR top-up entered by mistake on 16 Dec 2026, saw the
-- 70 EUR still on the patient, and had no way left to take it off.
--
-- A credit row with a payment_id is a restatement of that payment and nothing
-- else, so it goes with it. Rows that are not restatements -- the PracticeHub
-- cutover entries, goodwill credits, credit added before the payment row
-- existed, and the negative rows that record credit being spent -- carry no
-- payment_id and are untouched.
--
-- compat-ok: the foreign key is dropped and re-added under the same name with
-- only its ON DELETE changed, so account_credits and payments keep exactly
-- the one relationship they already had; the flagged embeds are
-- facturas -> payments and do not involve account_credits at all.

alter table account_credits drop constraint account_credits_payment_id_fkey;

alter table account_credits
  add constraint account_credits_payment_id_fkey
  foreign key (payment_id) references payments(id) on delete cascade;

comment on column account_credits.payment_id is
  'The payment this credit row restates, when the same money was written down twice: adding credit records a payment (the money arrived) and this row (what the patient can still direct). Set only there. A row with a payment_id is not counted again in the balance -- its payment already is -- and is deleted with that payment. Null on adjustments that came through no payment at all: the PracticeHub cutover entries, goodwill credits, everything added before the payment row existed, and the negative rows that record credit being spent.';
