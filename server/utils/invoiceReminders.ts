import type { AutomationFilters } from '~/server/utils/evaluateAutomationFilters'
import { ruleFiltersMatch } from '~/server/utils/evaluateAutomationFilters'
import { dispatchPatientRule } from '~/server/utils/automationEngine'
import { formatMoney, type MoneyCurrency } from '~/utils/money'
import { accountCurrency } from '~/server/utils/accountMoney'
import { overdueWindow } from '~/utils/invoiceReminders'
import { rulesOnMoment } from '~/server/utils/automationAtomRules'
import { isDateAtom } from '~/utils/automationTrigger'
import { invoicePayToken, payLinkFor } from '~/server/utils/invoicePayLink'
import { fetchAllRows, fetchByIds } from '~/composables/useFetchAllRows'

const SEND_CONCURRENCY = 5

// An invoice N days after it was issued (subject invoice, moment issued, with
// a timing in days). With the "still unpaid" filter (filters.invoice_unpaid)
// it is the payment reminder the invoice.overdue trigger was: only invoices
// still owed, by at least 50 cents, of patients whose reminders are not
// paused. Without it, every invoice issued that day, paid or not -- a
// follow-up rather than a chase. Run once a day from the daily
// automations cron (birthday-cron.post.ts) -- a day is the right grain, and
// it spares a new cron job, which would have to be scheduled by hand against
// production before anything called it.
//
// Only invoices that crossed N days in the last few days, never every old
// debt at once: switching a reminder on must not message every patient who
// has owed something since the PracticeHub import. A day the cron missed is
// caught by the window's slack; automation_invoice_sends keeps each
// (automation, invoice) to one message whatever the cron does, and invoices of
// the same person found in the same run share it.
//
// Skipped: paid or void invoices, refunds, nothing left to pay (under 50
// cents, Stripe's minimum), and patients whose reminders are paused
// (patients.invoice_reminders_paused). A minor or a do-not-contact patient is
// skipped by the sending itself, as for every automation.
export async function runInvoiceReminders(service: any, origin: string, now = new Date()): Promise<number> {
  const rules = (await rulesOnMoment(service, 'invoice', 'issued')).filter((r) => isDateAtom(r.atom))
  if (rules.length === 0) return 0

  type DueInvoice = { id: string; patient_id: string; invoice_number: string; total_cents: number; pay_token: string | null; created_at: string }
  const due: { rule: { id: string; account_id: string; filters: AutomationFilters; unpaid: boolean }; invoice: DueInvoice }[] = []
  for (const atomRule of rules) {
    const unpaid = (atomRule.filters as AutomationFilters | null)?.invoice_unpaid === true
    const rule = { id: atomRule.id, account_id: atomRule.account_id, filters: (atomRule.filters ?? {}) as AutomationFilters, unpaid }
    // The old trigger read Number(days_overdue) || 7; its rules carry that number as their timing.
    const { from, to } = overdueWindow(Number(atomRule.atom.timing?.amount) || 7, now)
    const invoices = await fetchAllRows<DueInvoice>((first, last) => {
      const query = service
        .from('invoices')
        .select('id, patient_id, invoice_number, total_cents, pay_token, created_at')
        .eq('account_id', rule.account_id)
        .eq('is_refund', false)
        .gte('created_at', from.toISOString())
        .lt('created_at', to.toISOString())
      return (unpaid ? query.eq('status', 'unpaid') : query.neq('status', 'void').is('external_reference', null)).order('id').range(first, last)
    })
    if (!invoices.length) continue
    // In chunks, as every list of ids that grows with the clinic (fetchByIds).
    const sent = await fetchByIds<{ invoice_id: string }>(invoices.map((i) => i.id), (ids) => service.from('automation_invoice_sends').select('invoice_id').eq('rule_id', rule.id).in('invoice_id', ids))
    const already = new Set(sent.map((s) => s.invoice_id))
    for (const invoice of invoices) if (!already.has(invoice.id) && invoice.patient_id) due.push({ rule, invoice })
  }
  if (due.length === 0) return 0

  const patientIds = [...new Set(due.map((d) => d.invoice.patient_id))]
  const patients = await fetchByIds<{ id: string }>(patientIds, (ids) => service
    .from('patients')
    .select('id, first_name, last_name, email, is_minor, do_not_contact, marketing_channels, invoice_reminders_paused, date_of_birth, address, city, postal_code, country, national_id, occupation, gender, emergency_contact, preferred_language')
    .in('id', ids))
  const patientsById = new Map(patients.map((p) => [p.id, p]))
  // What each account's money is in (accounts.region), read once per account.
  const currencies = new Map<string, Promise<MoneyCurrency>>()
  const currencyOf = (accountId: string) => {
    if (!currencies.has(accountId)) currencies.set(accountId, accountCurrency(service, accountId))
    return currencies.get(accountId)!
  }

  // One message per person, not one per invoice: three visits left unpaid the
  // same week used to be three reminders in the same second. The invoices a
  // rule chases go together -- their numbers, the total owed, and one link that
  // takes them one after another (api/pay/[token].get.ts). A follow-up that is
  // not a chase (no "still unpaid") stays one per invoice.
  const groups = new Map<string, typeof due>()
  for (const d of due) {
    const key = d.rule.unpaid ? `${d.rule.id}:${d.invoice.patient_id}` : `${d.rule.id}:invoice:${d.invoice.id}`
    const group = groups.get(key)
    if (group) group.push(d)
    else groups.set(key, [d])
  }

  const flags = await mapWithConcurrency([...groups.values()], SEND_CONCURRENCY, async (group) => {
    const { rule } = group[0]!
    const patient = patientsById.get(group[0]!.invoice.patient_id) as ({ id: string; invoice_reminders_paused: boolean } & Record<string, any>) | undefined
    if (!patient || (rule.unpaid && patient.invoice_reminders_paused)) return false

    // What is still owed now: each invoice less what has been paid on it.
    const owing: { invoice: DueInvoice; owed: number }[] = []
    for (const { invoice } of group) {
      const { data: payments, error: paymentsError } = await service.from('payments').select('amount_cents').eq('invoice_id', invoice.id)
      // Unread is not unpaid: nobody is asked for money they may have paid. Not
      // claimed yet, so tomorrow's run looks again.
      if (paymentsError) continue
      const owed = invoice.total_cents - (payments ?? []).reduce((s: number, p: { amount_cents: number }) => s + p.amount_cents, 0)
      if (rule.unpaid && owed < 50) continue
      owing.push({ invoice, owed })
    }
    if (owing.length === 0) return false
    if (!(await ruleFiltersMatch(service, patient.id, rule.filters))) return false

    // Claimed before sending, so two overlapping runs cannot both send.
    const { data: claimed } = await service
      .from('automation_invoice_sends')
      .upsert(owing.map(({ invoice }) => ({ rule_id: rule.id, invoice_id: invoice.id, account_id: rule.account_id })), { onConflict: 'rule_id,invoice_id', ignoreDuplicates: true })
      .select('invoice_id')
    const mine = new Set((claimed ?? []).map((c: { invoice_id: string }) => c.invoice_id))
    const chased = owing.filter(({ invoice }) => mine.has(invoice.id)).sort((a, b) => a.invoice.created_at.localeCompare(b.invoice.created_at))
    if (chased.length === 0) return false

    const tokens: string[] = []
    for (const { invoice } of chased) {
      const token = await invoicePayToken(service, invoice)
      if (token) tokens.push(token)
    }

    await dispatchPatientRule(service, service, rule.account_id, rule.id, patient as any, origin, undefined, undefined, {
      invoiceNumber: chased.map(({ invoice }) => invoice.invoice_number).join(', '),
      invoiceAmountOwed: formatMoney(Math.max(0, chased.reduce((s, c) => s + c.owed, 0)), { currency: await currencyOf(rule.account_id) }),
      invoicePayLink: tokens.length ? payLinkFor(origin, tokens) : '',
    })
    return true
  })
  return flags.filter(Boolean).length
}
