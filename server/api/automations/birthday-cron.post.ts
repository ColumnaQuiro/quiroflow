import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { ruleFiltersMatch, type AutomationFilters } from '~/server/utils/evaluateAutomationFilters'
import { dispatchPatientRule } from '~/server/utils/automationEngine'
import { DEFAULT_CLINIC_TIMEZONE, clinicDateOf } from '~/utils/clinicClock'
import { isBirthdayOn } from '~/utils/birthday'
import { runInvoiceReminders } from '~/server/utils/invoiceReminders'
import { rulesOnMoment } from '~/server/utils/automationAtomRules'
import { shiftDate } from '~/utils/automationTriggerMatch'
import { withTransientRetry } from '~/server/utils/supabaseRetry'

// See server/utils/concurrency.ts -- bounds how many patients' birthday
// actions run at once so a day with birthdays across many accounts still
// finishes promptly without approaching the shared send-provider rate limit.
const SEND_CONCURRENCY = 5

type PatientRow = {
  id: string
  account_id: string
  clinic_id: string | null
  first_name: string
  last_name: string | null
  email: string | null
  date_of_birth: string | null
} & Record<string, any>

// Fires the automations on a patient's birthday (subject patient, moment
// birthday: on the day, or N days before or after it) -- the one automation trigger that
// isn't a client action, so unlike every other trigger in fire.post.ts it
// has to be invoked on a schedule. There's no scheduled-function wiring
// between this Nitro build and Netlify, so a Postgres pg_cron job calls
// this endpoint once a day via pg_net instead (see the migration this
// shipped with) -- no session exists on that call, so a shared secret
// header stands in for auth, same idea as the WhatsApp webhook's verify
// token.
//
// "Today" is each clinic's own date, and each (rule, patient, date) fires at
// most once: calling this twice on the same day sends nothing the second
// time (automation_birthday_sends).
export default defineEventHandler(async (event) => {
  const runtimeConfig = useRuntimeConfig()
  const secret = getHeader(event, 'x-cron-secret')
  if (!runtimeConfig.cronSecret || secret !== runtimeConfig.cronSecret) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const supabase = serverSupabaseServiceRole<Database>(event)

  // The daily automations run here too: payment reminders for unpaid
  // invoices (invoice.overdue, server/utils/invoiceReminders.ts). Their own
  // failure never stops the birthdays.
  const invoiceReminders = await runInvoiceReminders(supabase, getRequestURL(event).origin).catch((e: unknown) => {
    console.error('[birthday-cron] invoice reminders failed', e)
    return 0
  })

  // The rules first: with none, nobody's birthday needs reading. Each one's
  // timing says which birthday it is about today -- today's for "on the day",
  // the one N days ago for "N days after", the one in N days for "before".
  const rules = await rulesOnMoment(supabase, 'patient', 'birthday')
  const shiftOf = (r: (typeof rules)[number]) => (r.atom.timing?.unit === 'days' ? (r.atom.timing.direction === 'before' ? 1 : -1) * Math.round(Number(r.atom.timing.amount) || 0) : 0)
  if (rules.length === 0) return { fired: 0, invoiceReminders }
  const shifts = [...new Set(rules.map(shiftOf))]

  // Every patient with a date of birth, a page at a time: PostgREST caps a
  // response at 1000 rows (supabase/config.toml max_rows), and a clinic past
  // that used to have everyone after the thousandth quietly skipped.
  const PAGE = 1000
  const all: PatientRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('patients')
      .select('id, account_id, clinic_id, first_name, last_name, email, is_minor, do_not_contact, marketing_channels, date_of_birth, address, city, postal_code, country, national_id, occupation, gender, emergency_contact, preferred_language')
      .not('date_of_birth', 'is', null)
      // Not someone marked inactive -- they left, or they died -- as every
      // automation aimed at a group leaves them out.
      .neq('status', 'inactive')
      .in('account_id', [...new Set(rules.map((r) => r.account_id))])
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    all.push(...(data ?? []))
    if (!data || data.length < PAGE) break
  }

  // Whatever zone a clinic is in, its "today" is UTC's yesterday, today or
  // tomorrow -- so only those birthdays need a clinic looked up at all.
  const now = new Date()
  const nearby = [-1, 0, 1].flatMap((d) => shifts.map((shift) => shiftDate(clinicDateOf(new Date(now.getTime() + d * 24 * 3600 * 1000), 'UTC'), shift)))
  const candidates = all.filter((p) => nearby.some((date) => isBirthdayOn(p.date_of_birth, date)))
  if (candidates.length === 0) return { fired: 0, invoiceReminders }

  // The server's clock is UTC, and at 23:30 UTC it is already tomorrow in
  // Madrid. A patient's own clinic decides their "today"; one with no clinic
  // uses the account's first active clinic -- the same fallback the sender
  // uses for the clinic's name and time zone.
  const { data: clinics } = await supabase
    .from('clinics')
    .select('id, account_id, timezone, archived_at')
    .in('account_id', [...new Set(candidates.map((p) => p.account_id))])
    .order('created_at')
  const zoneByClinic = new Map((clinics ?? []).map((c) => [c.id, c.timezone || DEFAULT_CLINIC_TIMEZONE]))
  const zoneByAccount = new Map<string, string>()
  for (const c of clinics ?? []) {
    if (!c.archived_at && !zoneByAccount.has(c.account_id)) zoneByAccount.set(c.account_id, c.timezone || DEFAULT_CLINIC_TIMEZONE)
  }
  const zoneOf = (p: { account_id: string; clinic_id: string | null }) =>
    (p.clinic_id ? zoneByClinic.get(p.clinic_id) : undefined) || zoneByAccount.get(p.account_id) || DEFAULT_CLINIC_TIMEZONE

  const birthdayPatients = candidates
    .map((patient) => ({ patient, localDate: clinicDateOf(now, zoneOf(patient)) }))
    .filter(({ patient, localDate }) => shifts.some((shift) => isBirthdayOn(patient.date_of_birth, shiftDate(localDate, shift))))
  if (birthdayPatients.length === 0) return { fired: 0, invoiceReminders }

  const origin = getRequestURL(event).origin
  const firedCounts = await mapWithConcurrency(birthdayPatients, SEND_CONCURRENCY, async ({ patient, localDate }) => {
    const accountRules = rules.filter((r) => r.account_id === patient.account_id && isBirthdayOn(patient.date_of_birth, shiftDate(localDate, shiftOf(r))))
    let count = 0
    for (const rule of accountRules) {
      if (!(await ruleFiltersMatch(supabase, patient.id, rule.filters as AutomationFilters))) continue
      // The day is claimed before anything is sent, so a second call on the
      // same local date -- a retried request, a manual run -- finds it taken.
      // Claimed rather than checked-then-written: two overlapping calls cannot
      // both win.
      //
      // This runs once a day, so a claim lost to a passing 502 was that
      // patient's birthday message gone for the year (it happened on 22 Dec
      // and 1 Jan). It is asked again: repeating the upsert is harmless, and
      // if the first one did land, the repeat finds the day taken and sends
      // nothing -- never twice.
      const { data: claimed, error } = await withTransientRetry(() =>
        supabase
          .from('automation_birthday_sends')
          .upsert(
            { rule_id: rule.id, patient_id: patient.id, local_date: localDate, account_id: patient.account_id },
            { onConflict: 'rule_id,patient_id,local_date', ignoreDuplicates: true },
          )
          .select('rule_id'),
      )
      if (error) {
        console.error(`[birthday-cron] could not claim rule ${rule.id} for patient ${patient.id}: ${error.message}`)
        continue
      }
      if (!claimed || claimed.length === 0) continue
      await dispatchPatientRule(supabase, supabase, patient.account_id, rule.id, patient, origin)
      count += 1
    }
    return count
  })

  return { fired: firedCounts.reduce((a, b) => a + b, 0), invoiceReminders }
})
