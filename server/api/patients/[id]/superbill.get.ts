import { parseDiagnosisCodes } from '~/utils/superbill'

// A patient's superbill (US) for a period: ?from=YYYY-MM-DD&to=YYYY-MM-DD,
// optionally &codes=M99.01,M99.02 to print other diagnosis codes than the
// patient's own. ?preview=1 answers with what it would print, as JSON, for the
// dialog that offers it (components/patients/SuperbillDialog.vue).
export default defineEventHandler(async (event) => {
  const patientId = getRouterParam(event, 'id')!
  // The same gate as the account statement (statement.get.ts): it is the
  // patient's billing history on paper.
  const { supabase, teamMember } = await requireAllPermissions(event, ['billing_access', 'billing_history_view'])
  const q = getQuery(event)
  const from = typeof q.from === 'string' ? q.from : ''
  const to = typeof q.to === 'string' ? q.to : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    throw createError({ statusCode: 400, statusMessage: 'A period from and to (YYYY-MM-DD) is needed' })
  }
  const codes = typeof q.codes === 'string' ? parseDiagnosisCodes(q.codes) : null

  const data = await loadSuperbillData(supabase, patientId, { from, to, diagnosisCodes: codes })
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })

  if (q.preview) {
    return {
      from: data.from,
      to: data.to,
      lines: data.lines.length,
      totals: data.totals,
      planNames: data.planNames,
      withoutCode: data.withoutCode,
      withoutCharge: data.withoutCharge,
      diagnoses: data.diagnoses,
      providers: data.providers,
      hasEmail: !!data.patient.email,
      canContact: !data.patient.isMinor && !data.patient.doNotContact,
    }
  }

  const [pdf] = await Promise.all([generateSuperbillPdf(data), logPatientAccess(supabase, teamMember.account_id, 'statement_pdf', patientId)])
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `attachment; filename="superbill-${from}-${to}.pdf"`)
  return pdf
})
