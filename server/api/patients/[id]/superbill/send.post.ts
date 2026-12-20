import { parseDiagnosisCodes } from '~/utils/superbill'

// Emails a patient their superbill (US) for a period. Body: { from, to, codes? }.
export default defineEventHandler(async (event) => {
  const patientId = getRouterParam(event, 'id')!
  const { supabase, teamMember } = await requireAllPermissions(event, ['billing_access', 'billing_history_view'])
  const body = await readBody<{ from?: string; to?: string; codes?: string }>(event)
  const from = body?.from ?? ''
  const to = body?.to ?? ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    throw createError({ statusCode: 400, statusMessage: 'A period from and to (YYYY-MM-DD) is needed' })
  }
  const codes = body?.codes ? parseDiagnosisCodes(body.codes) : null

  const data = await loadSuperbillData(supabase, patientId, { from, to, diagnosisCodes: codes })
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })
  // The same refusal as the statement's email (statement/send.post.ts).
  if (data.patient.isMinor || data.patient.doNotContact) {
    throw createError({ statusCode: 400, statusMessage: 'This patient cannot be contacted (under age or marked do not contact).' })
  }
  if (!data.patient.email) throw createError({ statusCode: 400, statusMessage: 'Patient has no email address' })

  const pdf = await generateSuperbillPdf(data)
  await sendResendEmail({
    to: data.patient.email,
    subject: `Your superbill from ${data.clinic?.name ?? 'your clinic'}`,
    html: superbillEmailHtml(data),
    attachments: [{ filename: `superbill-${from}-${to}.pdf`, content: pdf.toString('base64') }],
    accountId: teamMember.account_id,
  })
  return { sent: true }
})
