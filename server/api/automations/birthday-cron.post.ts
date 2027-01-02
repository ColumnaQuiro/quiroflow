import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { runInvoiceReminders } from '~/server/utils/invoiceReminders'
import { enrolBirthdays } from '~/server/utils/birthdayAutomations'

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
// time (automation_birthday_sends). A rule that says at what time is not
// fired here but by lead-sequence-cron, every 15 minutes.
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
  const origin = getRequestURL(event).origin
  const invoiceReminders = await runInvoiceReminders(supabase, origin).catch((e: unknown) => {
    console.error('[birthday-cron] invoice reminders failed', e)
    return 0
  })

  return { fired: await enrolBirthdays(supabase, origin, 'daily'), invoiceReminders }
})
