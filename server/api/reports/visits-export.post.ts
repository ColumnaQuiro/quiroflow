import { toCsv } from '~/server/utils/zipStore'
import { loadPeriodVisits } from '~/server/utils/periodVisits'
import { DEFAULT_CLINIC_TIMEZONE, nextDate, startOfLocalDate } from '~/utils/clinicClock'
import { visitAttended, visitRows } from '~/utils/visitsExport'

// Informes > Exportaciones de datos > Citas: a period's appointments as a
// CSV, one row each with the patient's name and DNI/NIE (utils/visitsExport,
// the same rows as visitas.csv in the Gestoría ZIP). { from, to } as
// YYYY-MM-DD on the clinic's clock, at most a year.
//   allStatuses: false (default)  the visits that took place
//   allStatuses: true             every appointment, with an Estado column
// What each visit was charged only for someone with billing access as well;
// reports access alone gets the visits without the money.
const MAX_DAYS = 366

export default defineEventHandler(async (event) => {
  const { supabase, teamMember, subscription } = await requirePermission(event, 'reports_access')
  assertDataExportAllowed(subscription)
  const body = await readBody<{ from?: string; to?: string; allStatuses?: boolean }>(event)
  const iso = /^\d{4}-\d{2}-\d{2}$/
  if (!body?.from || !body.to || !iso.test(body.from) || !iso.test(body.to) || body.to < body.from) {
    throw createError({ statusCode: 400, statusMessage: 'from and to are required (YYYY-MM-DD)' })
  }
  if ((Date.parse(body.to) - Date.parse(body.from)) / 86_400_000 > MAX_DAYS) {
    throw createError({ statusCode: 400, statusMessage: 'At most a year at a time' })
  }
  const accountId = teamMember.account_id

  const [{ data: clinic }, billing, ownOnly] = await Promise.all([
    supabase.from('clinics').select('timezone').is('archived_at', null).order('created_at').limit(1).maybeSingle(),
    teamMember.is_owner ? Promise.resolve({ data: true }) : supabase.rpc('has_permission', { target_account_id: accountId, perm_key: 'billing_access' }),
    teamMember.is_owner ? Promise.resolve({ data: false }) : supabase.rpc('has_restriction', { target_account_id: accountId, perm_key: 'reports_own_only' }),
  ])
  // Exportaciones de datos is a clinic-wide report (utils/routePermissions
  // CLINIC_WIDE_REPORTS): a role limited to its own figures is not shown it,
  // and this is what makes the server agree.
  if (ownOnly.data === true) throw createError({ statusCode: 403, statusMessage: 'Missing permission: reports_access' })
  const tz = clinic?.timezone || DEFAULT_CLINIC_TIMEZONE
  const visits = await loadPeriodVisits(supabase, accountId, startOfLocalDate(body.from, tz).toISOString(), startOfLocalDate(nextDate(body.to), tz).toISOString())
  const rows = visitRows(visits, { timeZone: tz, allStatuses: !!body.allStatuses, money: billing.data === true })
  return { csv: toCsv(rows), count: rows.length, attended: visits.filter(visitAttended).length }
})
