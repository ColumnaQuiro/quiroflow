import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { pushAppointmentEvent, pushPatientAction } from '~/server/utils/staffPush'
import { refundVisitCardPayments, visitCardPayments } from '~/server/utils/appPayments'
import { offerNextWaitlistEntry } from '~/server/utils/waitlistOffer'
import { ruleFiltersMatch, type AutomationFilters } from '~/server/utils/evaluateAutomationFilters'
import { dispatchPatientRule } from '~/server/utils/automationEngine'
import { rulesForRaisedEvent } from '~/server/utils/automationAtomRules'
import { returnBonoSessionOfCancelledVisit } from '~/server/utils/returnBonoSession'
import { accountCurrency } from '~/server/utils/accountMoney'
import { formatMoney } from '~/utils/money'

// A patient cancelling their own visit, from the app or the web portal.
//
// It used to be a bare cancel_patient_appointment RPC from the browser, and
// so it told nobody: no push to the practitioner ("changes" -- which a
// patient's WhatsApp cancellation does send), no appointment.cancelled
// automation, and no offer of the freed slot to the waitlist, all of which a
// staff cancellation and a WhatsApp one do. The slot just sat empty.
//
// The cancellation itself is still the RPC, run as the patient: ownership,
// the notice window and the status are all checked there, exactly as
// before. Only once it has succeeded does the rest run, on the service role
// (as webhook.post.ts and offer-next.post.ts do) -- and a failure in any of
// it never undoes or fails the cancellation the patient asked for.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ appointmentId?: string }>(event)
  if (!body?.appointmentId) throw createError({ statusCode: 400, statusMessage: 'appointmentId is required' })

  const { supabase } = await requireAuthedUser(event)
  // The RPC accepts a visit that is already cancelled, so without this a
  // repeated call (a double tap, a retry) would tell everyone again.
  const { data: before } = await supabase.from('appointments').select('status').eq('id', body.appointmentId).maybeSingle()
  if (before?.status === 'cancelled') return { cancelled: true, offered: false }
  const { data: result, error } = await supabase.rpc('cancel_patient_appointment', { p_appointment_id: body.appointmentId })
  if (error) throw createError({ statusCode: 400, statusMessage: error.message })
  // Two calls at once both read 'booked' above; the RPC locks the visit, so
  // only one of them is the cancellation (20261228230000).
  if ((result as { already_cancelled?: boolean } | null)?.already_cancelled) return { cancelled: true, offered: false }

  const service = serverSupabaseServiceRole<Database>(event)
  const { data: appt } = await service
    .from('appointments')
    .select('id, account_id, clinic_id, room_id, practitioner_id, appointment_type_id, patient_id, starts_at, ends_at, status, class_session_id')
    .eq('id', body.appointmentId)
    .maybeSingle()
  if (!appt || appt.status !== 'cancelled') return { cancelled: true }

  const origin = getRequestURL(event).origin
  const after = async (what: string, run: () => Promise<unknown>) => {
    try {
      await run()
    } catch (err) {
      console.error(`[patient-cancel] ${what} failed for ${appt.id}`, err)
    }
  }

  // A bono session already drawn on it goes back first, as in
  // afterUnattendedCancellation. Never throws.
  await returnBonoSessionOfCancelledVisit(service, appt.id)
  await after('staff push', () => pushAppointmentEvent(service, appt.id, 'cancelled'))
  await after('automations', async () => {
    const { data: patient } = await service
      .from('patients')
      .select('id, first_name, last_name, email, is_minor, do_not_contact, marketing_channels')
      .eq('id', appt.patient_id)
      .maybeSingle()
    if (!patient) return
    const rules = await rulesForRaisedEvent(service, appt.account_id, 'appointment.cancelled')
    for (const rule of rules ?? []) {
      if (!(await ruleFiltersMatch(service, patient.id, rule.filters as AutomationFilters, appt.id))) continue
      await dispatchPatientRule(service, service, appt.account_id, rule.id, patient, origin, appt.id, {
        triggerEvent: 'appointment.cancelled',
        patientId: patient.id,
        appointmentId: appt.id,
      })
    }
  })
  let offered = false
  await after('waitlist offer', async () => {
    offered = (await offerNextWaitlistEntry(service, origin, {
      accountId: appt.account_id,
      clinicId: appt.clinic_id,
      roomId: appt.room_id,
      practitionerId: appt.practitioner_id,
      appointmentTypeId: appt.appointment_type_id,
      startsAt: appt.starts_at,
      endsAt: appt.ends_at,
      classSessionId: appt.class_session_id,
    })) > 0
  })
  // Paid ahead from the app: the money goes back to the card. A patient can
  // only cancel inside the clinic's notice window (the RPC above), so there is
  // no fee to keep. Only what was paid from the app -- an online-booking
  // deposit stays the clinic's call, as before. If Stripe refuses, the visit
  // is still cancelled and the clinic is told the money is owed back.
  let refundedCents = 0
  await after('refund', async () => {
    try {
      refundedCents = (await refundVisitCardPayments(event, service, appt, { reason: 'Cita cancelada desde la app', onlyAppPayments: true })).refundedCents
    } catch (err) {
      await pushPatientAction(service, {
        patientId: appt.patient_id,
        practitionerId: appt.practitioner_id,
        title: 'Devolución pendiente',
        body: 'Una visita pagada desde la app se ha cancelado y no se ha podido devolver el pago. Hazlo desde su ficha.',
        notice: { what: 'refund_pending' },
      })
      throw err
    }
  })
  // Paid ahead at the desk (cash, a card terminal, Bizum): the app cannot hand
  // that back, so the clinic is told, rather than the money sitting on a
  // cancelled visit where nobody looks. Refunded from the patient's Money tab.
  await after('desk money notice', async () => {
    const desk = (await visitCardPayments(service, appt.id, { deskMoney: true })).filter((p) => !p.stripe_payment_intent_id)
    const cents = desk.reduce((sum, p) => sum + p.refundableCents, 0)
    if (cents <= 0) return
    const currency = await accountCurrency(service, appt.account_id)
    const amount = formatMoney(cents, { currency })
    await pushPatientAction(service, {
      patientId: appt.patient_id,
      practitionerId: appt.practitioner_id,
      title: 'Visita pagada cancelada',
      body: `Ha cancelado desde la app una visita que pagó por adelantado en recepción (${amount}). Si hay que devolvérselo, hazlo desde su ficha › Dinero.`,
      notice: { what: 'paid_cancelled', amount_cents: cents, currency },
    })
  })
  return { cancelled: true, offered, refundedCents }
})
