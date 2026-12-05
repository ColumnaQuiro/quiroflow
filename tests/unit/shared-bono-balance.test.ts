import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { sharedBonoBalanceCentsOf, spendableCreditOf, type SharedBonoDrawRow } from '../../utils/owing'

// A visit drawn on somebody else's bono is charged to whoever had it and paid
// out of the owner's money, so its value moves from the owner to them -- see
// utils/owing sharedBonoBalanceCentsOf and
// 20261205192418_shared_bono_visit_moves_the_balance.sql, whose
// patient_live_balances adds the same term.

const OWNER = 'owner'
const CHILD = 'child'
const SIBLING = 'sibling'

/** The balance as usePatientFinancialSummary computes it, reduced to what this term touches. */
function balanceOf(patientId: string, moneyInCents: number, chargedCents: number, draws: SharedBonoDrawRow[]): number {
  return moneyInCents - chargedCents + sharedBonoBalanceCentsOf(draws, patientId)
}

const draw = (patient_id: string, owner_patient_id: string, amount_cents: number): SharedBonoDrawRow => ({ patient_id, owner_patient_id, amount_cents })

describe('A visit on a shared bono', () => {
  // The owner pays 400 for a 10-session bono shared with their child, and the
  // child takes three sessions at 40, each receipt paid from the bono.
  const draws = [draw(CHILD, OWNER, 4000), draw(CHILD, OWNER, 4000), draw(CHILD, OWNER, 4000)]

  it('leaves the child owing nothing for visits their family prepaid', () => {
    expect(balanceOf(CHILD, 0, 12000, draws)).toBe(0)
  })

  it('takes the child\'s sessions off the owner', () => {
    expect(balanceOf(OWNER, 40000, 0, draws)).toBe(28000)
  })

  it('does not change what the family has between them', () => {
    const before = 40000 - 12000
    expect(balanceOf(OWNER, 40000, 0, draws) + balanceOf(CHILD, 0, 12000, draws)).toBe(before)
  })

  it('no longer offers the owner the child\'s sessions as credit to spend', () => {
    // Seven sessions left on the bono (280) are committed; nothing else is the owner's to spend.
    const spendable = (balanceCents: number) => spendableCreditOf({ creditLedgerCents: 0, balanceCents, outstandingCents: 0, bonoValueCents: 28000 })
    expect(spendable(40000)).toBe(12000) // before: the child's three sessions, offered as credit
    expect(spendable(balanceOf(OWNER, 40000, 0, draws))).toBe(0)
  })

  it('moves only what the bono paid when part of the receipt was paid in money', () => {
    // A 40 receipt with 10 paid in cash: the view hands over 30.
    const partly = [draw(CHILD, OWNER, 3000)]
    expect(balanceOf(CHILD, 1000, 4000, partly)).toBe(0)
    expect(balanceOf(OWNER, 40000, 0, partly)).toBe(37000)
  })

  it('counts each relative against the owner, and only their own visits for them', () => {
    const family = [draw(CHILD, OWNER, 4000), draw(SIBLING, OWNER, 3500), draw(SIBLING, OWNER, 3500)]
    expect(sharedBonoBalanceCentsOf(family, OWNER)).toBe(-11000)
    expect(sharedBonoBalanceCentsOf(family, CHILD)).toBe(4000)
    expect(sharedBonoBalanceCentsOf(family, SIBLING)).toBe(7000)
  })

  it('reads both directions when two people share bonos with each other', () => {
    const mutual = [draw(CHILD, OWNER, 4000), draw(OWNER, CHILD, 2500)]
    expect(sharedBonoBalanceCentsOf(mutual, OWNER)).toBe(-4000 + 2500)
    expect(sharedBonoBalanceCentsOf(mutual, CHILD)).toBe(4000 - 2500)
  })

  it('moves nothing for someone outside the draw, or with no draws at all', () => {
    expect(sharedBonoBalanceCentsOf(draws, SIBLING)).toBe(0)
    expect(sharedBonoBalanceCentsOf([], OWNER)).toBe(0)
  })

  it('moves nothing for a row naming the same patient on both sides', () => {
    // The view never returns one (pp.patient_id <> i.patient_id); a visit on your own bono is not a transfer.
    expect(sharedBonoBalanceCentsOf([draw(OWNER, OWNER, 4000)], OWNER)).toBe(0)
  })
})

describe('shared_bono_draws, as the migration defines it', () => {
  const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/20261205192418_shared_bono_visit_moves_the_balance.sql'), 'utf8')
  const view = sql.slice(sql.indexOf('create or replace view public.shared_bono_draws'), sql.indexOf('comment on view public.shared_bono_draws'))
  const balances = sql.slice(sql.indexOf('create or replace view public.patient_live_balances'), sql.indexOf('revoke all on public.patient_live_balances'))

  it('looks only at paid receipts that are not refunds, drawn on another patient\'s bono', () => {
    expect(view).toContain("i.status = 'paid'")
    expect(view).toContain('not coalesce(i.is_refund, false)')
    expect(view).toContain('pp.patient_id <> i.patient_id')
  })

  it('reaches a receipt only through a bono line, so imported receipts with no lines are untouched', () => {
    expect(view).toContain('join invoice_line_items li on li.invoice_id = i.id')
    expect(view).toContain('join package_purchases pp on pp.id = li.package_purchase_id')
  })

  it('leaves out a receipt the hand correction of 5 Dec 2026 already moved', () => {
    // A 'bono-cutover-familia' row netted every family in its account as of
    // when it was written: counting an older receipt again double counts.
    expect(view).toContain("c.external_reference like 'bono-cutover-familia%'")
    expect(view).toContain('c.account_id = i.account_id')
    // Pinned to the FIRST such row, so a corrective row added later does not move the cutoff.
    expect(view).toContain('i.created_at >= coalesce((')
    expect(view).toContain('select min(c.created_at)')
  })

  it('moves only the part of a receipt no payment covered', () => {
    expect(view).toContain('greatest(0, i.total_cents - coalesce(paid.amount_cents, 0))')
  })

  it('adds the draws to whoever had the visit and takes them off the owner, in balance_cents', () => {
    expect(balances).toContain('+ coalesce(drawn_in.amount_cents, 0) - coalesce(drawn_out.amount_cents, 0)')
    expect(balances).toContain('where d.patient_id = p.id')
    expect(balances).toContain('where d.owner_patient_id = p.id')
  })

  it('keeps the view\'s columns in their order and stays security invoker', () => {
    expect(balances.indexOf('p.id as patient_id')).toBeLessThan(balances.indexOf('p.account_id'))
    expect(balances.indexOf('p.account_id')).toBeLessThan(balances.indexOf('as balance_cents'))
    expect(balances.indexOf('as balance_cents')).toBeLessThan(balances.indexOf('as outstanding_cents'))
    expect(balances).toContain('with (security_invoker = true)')
  })
})
