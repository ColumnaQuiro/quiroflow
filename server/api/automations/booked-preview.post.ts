import { ruleFiltersMatch, type AutomationFilters } from '~/server/utils/evaluateAutomationFilters'
import { rulesForRaisedEvent } from '~/server/utils/automationAtomRules'

// Which "Reserva una cita" automations a visit the desk is about to book
// would start: the line under "Enviar confirmación por WhatsApp" in the
// calendar's new-visit panel and in checkout ("También se envía: …"). Ticked,
// they go with the booking; unticked, fire.post.ts is told `quiet` and starts
// none of them -- the box used to stop only the confirmation, and a clinic's
// own "booked" message went out to a patient the desk had chosen not to write
// to, with nothing on screen saying it would.
//
// Decided by the same filters the real send asks (ruleFiltersMatch), with
// the visit passed as a draft since it has no row yet. A patient not created
// yet (the panel's "new patient") is asked about as someone with no history,
// which is what they will be.
const NO_PATIENT = '00000000-0000-0000-0000-000000000000'

interface Body {
  patientId?: string | null
  appointmentTypeId?: string | null
  practitionerId?: string | null
  clinicId?: string | null
  startsAt?: string
}

export default defineEventHandler(async (event) => {
  const body = await readBody<Body>(event)
  const startsAt = body?.startsAt && !Number.isNaN(new Date(body.startsAt).getTime()) ? new Date(body.startsAt).toISOString() : null
  if (!startsAt) throw createError({ statusCode: 400, statusMessage: 'startsAt is required' })

  const { supabase, teamMember } = await requireTeamMember(event)
  const accountId = teamMember.account_id

  let patientId = NO_PATIENT
  if (body.patientId) {
    const { data: patient } = await supabase.from('patients').select('id, is_minor, do_not_contact').eq('id', body.patientId).eq('account_id', accountId).maybeSingle()
    if (!patient) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })
    // Nothing writes to them, ticked or not: there is nothing to name.
    if (patient.is_minor || patient.do_not_contact) return { rules: [] }
    patientId = patient.id
  }

  const rules = await rulesForRaisedEvent(supabase, accountId, 'appointment.booked')
  if (!rules.length) return { rules: [] }

  const { data: flags } = await supabase.from('automation_rules').select('id, dry_run').in('id', rules.map((r) => r.id))
  const testOnly = new Set(((flags ?? []) as { id: string; dry_run: boolean | null }[]).filter((r) => r.dry_run).map((r) => r.id))

  const draft = {
    appointment_type_id: body.appointmentTypeId || null,
    practitioner_id: body.practitionerId || null,
    clinic_id: body.clinicId || null,
    starts_at: startsAt,
    status: 'booked',
    source: 'staff',
  }
  const matched: { id: string; name: string }[] = []
  for (const rule of rules) {
    // A rule in test mode sends nobody anything: not worth a line.
    if (testOnly.has(rule.id)) continue
    if (!(await ruleFiltersMatch(supabase, patientId, rule.filters as AutomationFilters, undefined, draft))) continue
    matched.push({ id: rule.id, name: String(rule.name ?? '').trim() })
  }
  return { rules: matched.filter((r) => r.name) }
})
