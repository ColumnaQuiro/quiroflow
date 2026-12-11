import { VERIFACTU_SETTINGS_URL, delegatingClinic, mailOwners } from '~/server/utils/verifactuDelegationMail'
import { delegationConfirmedEmail, delegationReturnedEmail } from '~/utils/verifactuDelegation'

// QuiroFlow's decision on a clinic's authorisation. A statement about the AEAT
// made by a person: for an apoderamiento, that QuiroFlow has accepted IZ860 in
// the AEAT's office with its own certificate; for a colaboración social, that
// the signed document and the DNI with it have been checked. From then on the
// sender uses the platform certificate for that clinic.
//
//   { accepted: true }                    confirm; the clinic's owners are told
//   { accepted: false }                   withdraw a confirmation
//   { returned: true, reason: '…' }       send the document back with a reason;
//                                         the clinic's owners are told, and it
//                                         uploads again
//
// No hand countersignature: who confirmed and when (accepted_by, accepted_at)
// is QuiroFlow's acceptance of the representation, as the document's
// "Aceptación de la representación" asks.
export default defineEventHandler(async (event) => {
  const { supabase, admin } = await requireVerifactuPlatformOwner(event)
  const accountId = getRouterParam(event, 'accountId')!
  const body = await readBody<{ accepted?: boolean; returned?: boolean; reason?: string }>(event)
  const returning = body?.returned === true
  if (!returning && typeof body?.accepted !== 'boolean') throw createError({ statusCode: 400, statusMessage: 'accepted must be true or false' })

  const { data: delegation } = await admin
    .from('verifactu_delegations')
    .select('route, signed_document_uploaded_at, accepted_at')
    .eq('account_id', accountId)
    .maybeSingle()
  if (!delegation) throw createError({ statusCode: 404, statusMessage: 'That clinic has not asked QuiroFlow to send for it' })

  const { data: { user } } = await supabase.auth.getUser()
  const now = new Date().toISOString()
  const clinic = await delegatingClinic(admin, accountId)

  if (returning) {
    const reason = String(body?.reason ?? '').trim().slice(0, 1000)
    if (!reason) throw createError({ statusCode: 400, statusMessage: 'Say what has to change' })
    if (delegation.route !== 'colaboracion_social' || !delegation.signed_document_uploaded_at) {
      throw createError({ statusCode: 409, statusMessage: 'There is no document to return' })
    }
    const { error } = await admin
      .from('verifactu_delegations')
      .update({ returned_at: now, returned_by: user?.id ?? null, return_reason: reason, accepted_at: null, accepted_by: null })
      .eq('account_id', accountId)
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    await mailOwners(admin, accountId, delegationReturnedEmail({ clinicName: clinic.name, reason, settingsUrl: VERIFACTU_SETTINGS_URL }))
    return { ok: true }
  }

  if (body.accepted && delegation.route === 'colaboracion_social' && !delegation.signed_document_uploaded_at) {
    throw createError({ statusCode: 409, statusMessage: 'The clinic has not uploaded the signed document yet' })
  }
  const { error } = await admin
    .from('verifactu_delegations')
    .update(body.accepted ? { accepted_at: now, accepted_by: user?.id ?? null, returned_at: null, returned_by: null, return_reason: null } : { accepted_at: null, accepted_by: null })
    .eq('account_id', accountId)
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  if (body.accepted && !delegation.accepted_at) {
    await mailOwners(admin, accountId, delegationConfirmedEmail({ clinicName: clinic.name, settingsUrl: VERIFACTU_SETTINGS_URL }))
  }
  return { ok: true }
})
