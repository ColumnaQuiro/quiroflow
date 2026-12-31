import type { H3Event } from 'h3'
import { sendAsReceptionist, noteInConversation, type ReceptionistTarget } from '~/server/utils/receptionistSend'
import { runActionsList, type ActionRow, type PatientForAction } from '~/server/utils/runAutomationActions'
import { afterUnattendedCancellation } from '~/server/utils/unattendedCancellation'
import { isWithin24hWindow } from '~/server/utils/whatsappSend'
import { contactableTutor } from '~/server/utils/minorTutor'
import { clinicHasWhatsApp, patientSendRoutes } from '~/server/utils/patientSendRoutes'
import { sendResendEmail } from '~/server/utils/resend'
import { automaticSmsPhone, sendSms } from '~/server/utils/smsSend'
import { sendableEmailAddress } from '~/utils/emailAddress'
import type { SendChannel } from '~/utils/sendRoutes'
import { deskSms } from '~/utils/smsText'
import { currencyForRegion, formatMoney } from '~/utils/money'
import { accountRegionOf } from '~/server/utils/accountMoney'
import {
  DEPOSIT_TEMPLATES,
  DEPOSIT_TEMPLATE_BODIES,
  depositLanguage,
  depositLinkText,
  depositPaidText,
  depositReleasedText,
  depositReminderText,
  depositStep,
  depositWhen,
  type DepositTemplate,
} from '~/utils/depositRelease'

// The deposit that releases the slot.
//
// A type that asks for a deposit (appointment_types.online_payment_required)
// and gives the patient a time to pay it (deposit_hours_to_pay) leaves a
// deadline on the visit, appointments.payment_due_at:
//
//  - booked online: set by the database when the booking's invoice is made
//    (start_online_deposit_clock), the page having already shown the payment;
//  - booked by the receptionist or the desk, for a type that asks on every
//    booking (deposit_on_every_booking): the invoice and the deadline are made
//    by requestDeposit below, and the link goes to them by WhatsApp.
//
// Every 15 minutes (handover-reminder-cron, no pg_cron job of its own) each
// visit with a deadline is looked at once (depositStep):
//
//  - paid: the deadline goes, the visit is confirmed, and if a link was sent
//    to them they are told it arrived;
//  - not paid, some hours before the deadline: one reminder with the link;
//  - not paid at the deadline: cancelled as 'unpaid' and its invoice voided,
//    in one locked statement (release_unpaid_appointment), so a payment that
//    lands in the same second either wins or loses cleanly. They are told,
//    and the freed time goes where any cancellation's does: the waiting list,
//    and the earlier-visit offers that scan the diary;
//  - checked in, cancelled or moved out of the diary by a person: the
//    deadline goes, nothing is sent.
//
// Messages go as free text when they wrote in the last 24 hours, and as an
// approved Utility template otherwise (DEPOSIT_TEMPLATES). A template that is
// not approved is a logged problem, never a stopped release. A clinic without
// WhatsApp says them by text or email instead (noticeChannel).

/** Visits looked at per tick; a clinic has a handful a day. */
const MAX_PER_TICK = 200

export interface RequestedDeposit {
  invoiceId: string
  amountCents: number
  dueAt: string | null
  payLink: string
}

/**
 * The deposit invoice for a visit just booked, with its deadline, or null when
 * the type asks for none on this kind of booking. Idempotent: a visit that
 * already has one unpaid gets the same back. `writer` is the client the
 * caller writes with, so the audit trail names who booked.
 */
export async function requestDeposit(writer: any, origin: string, appointmentId: string): Promise<RequestedDeposit | null> {
  const { data, error } = await writer.rpc('request_appointment_deposit', { p_appointment_id: appointmentId })
  if (error) throw new Error(`could not ask for the deposit: ${error.message}`)
  const row = data as { invoice_id: string; amount_cents: number; due_at: string | null; pay_token: string } | null
  if (!row?.invoice_id || !row.pay_token || !(row.amount_cents > 0)) return null
  return { invoiceId: row.invoice_id, amountCents: row.amount_cents, dueAt: row.due_at, payLink: `${origin}/api/pay/${row.pay_token}` }
}

type PatientRow = PatientForAction & { preferred_language?: string | null }

const PATIENT_COLUMNS = 'id, first_name, last_name, email, is_minor, do_not_contact, marketing_channels, preferred_language'

async function clinicTimeZone(service: any, accountId: string, clinicId: string | null): Promise<string> {
  if (clinicId) {
    const { data } = await service.from('clinics').select('timezone').eq('id', clinicId).maybeSingle()
    if (data?.timezone) return data.timezone
  }
  const { data } = await service.from('clinics').select('timezone').eq('account_id', accountId).is('archived_at', null).order('created_at').limit(1)
  return ((data ?? []) as { timezone: string | null }[])[0]?.timezone || 'Europe/Madrid'
}

/** Whether they wrote on WhatsApp in the last 24 hours, as themselves or as the lead they were. */
async function whatsAppWindowOpen(service: any, accountId: string, patientId: string): Promise<boolean> {
  const { data: leads } = await service.from('leads').select('id').eq('account_id', accountId).eq('patient_id', patientId).limit(5)
  const leadIds = ((leads ?? []) as { id: string }[]).map((l) => l.id)
  const inbound = (query: any) => query.eq('account_id', accountId).eq('direction', 'inbound').neq('channel', 'sms').order('created_at', { ascending: false }).limit(1)
  const reads = [inbound(service.from('whatsapp_messages').select('created_at').eq('patient_id', patientId))]
  if (leadIds.length) reads.push(inbound(service.from('whatsapp_messages').select('created_at').in('lead_id', leadIds)))
  const results = (await Promise.all(reads)) as { data: { created_at: string }[] | null }[]
  const newest = results.flatMap((r) => r.data ?? []).map((m) => m.created_at).sort().pop() ?? null
  return isWithin24hWindow(newest)
}

/**
 * How a deposit's messages reach this patient: what the desk picked, or
 * WhatsApp where the clinic has it, as always. A clinic without it writes on
 * the patient's own channel out of the ones that work -- a time must not be
 * released on somebody nothing ever told.
 */
async function noticeChannel(service: any, accountId: string, patient: PatientRow, chosen?: SendChannel): Promise<SendChannel | null> {
  if (chosen) return chosen
  if (await clinicHasWhatsApp(service, accountId)) return 'whatsapp'
  const writeTo = patient.is_minor ? (await contactableTutor(service, patient.id))?.id : patient.id
  if (!writeTo) return null
  const [routes] = await patientSendRoutes(service, service, accountId, [writeTo], { as: 'automatic' })
  return routes?.preferred ?? null
}

/** Texts are in English only: what each clinic's number was approved for (smsText.ts). */
function noticeLanguage(patient: PatientRow, channel: SendChannel | null) {
  return channel === 'sms' ? 'en' : depositLanguage(patient.preferred_language)
}

/** By text or email, to the patient or, for a minor, their guardian. */
async function tellWithoutWhatsApp(service: any, accountId: string, patient: PatientRow, notice: Notice, channel: 'sms' | 'email'): Promise<boolean> {
  try {
    const tutor = patient.is_minor ? await contactableTutor(service, patient.id) : null
    if (patient.is_minor && !tutor) return false
    const writeTo = tutor?.id ?? patient.id
    const { data: visit } = await service.from('appointments').select('clinics(name)').eq('id', notice.appointmentId).maybeSingle()
    const clinicName: string = visit?.clinics?.name ?? ''
    if (channel === 'sms') {
      const phone = await automaticSmsPhone(service, accountId, writeTo)
      if (!phone) return false
      const { sent } = await sendSms(service, { accountId, ...phone, text: deskSms(clinicName, notice.text), patientId: writeTo, appointmentId: notice.appointmentId, purpose: 'other' })
      return sent
    }
    const to = sendableEmailAddress(tutor ? tutor.email : patient.email)
    if (!to) return false
    const language = depositLanguage(patient.preferred_language)
    const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const words = escape(notice.text).replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')
    const subject = language === 'en' ? `Your deposit at ${clinicName || 'the clinic'}` : `Tu depósito en ${clinicName || 'la clínica'}`
    await sendResendEmail({ to, subject, html: `<div style="font-family:sans-serif;font-size:15px;line-height:1.6"><p>${words}</p></div>`, accountId })
    return true
  } catch (err) {
    console.error(`[deposit] ${notice.template} for appointment ${notice.appointmentId} not sent by ${channel}:`, (err as Error)?.message ?? err)
    return false
  }
}

interface Notice {
  template: DepositTemplate
  text: string
  appointmentId: string
  extra: Record<string, string | undefined>
}

/**
 * One message to the patient: free text inside WhatsApp's window, the
 * approved template outside it. Whether it went; a failure is logged.
 */
async function tellPatient(event: H3Event, service: any, origin: string, accountId: string, patient: PatientRow, notice: Notice, channel: SendChannel | null): Promise<boolean> {
  if (patient.do_not_contact || !channel) return false
  if (channel !== 'whatsapp') return tellWithoutWhatsApp(service, accountId, patient, notice, channel)
  try {
    if (await whatsAppWindowOpen(service, accountId, patient.id)) {
      await sendAsReceptionist(event, service, accountId, { kind: 'patient', patientId: patient.id, channel: 'whatsapp' }, notice.text)
      return true
    }
  } catch (err) {
    // A window that closed a second ago, or a number Meta refuses as text:
    // the template is still worth a try.
    console.error(`[deposit] free text to ${patient.id} not sent, trying the template:`, (err as Error)?.message ?? err)
  }
  const action = {
    id: `deposit-${notice.template}`,
    action_type: 'whatsapp_template',
    config: {
      template_name: DEPOSIT_TEMPLATES[notice.template],
      template_language: 'es',
      match_patient_language: true,
      variables: DEPOSIT_TEMPLATE_BODIES[notice.template].sources.map((source) => ({ source })),
      // Listed by the message's own blanks, whichever the clinic took out.
      variables_by_slot: true,
    },
  } as ActionRow
  const problems = await runActionsList(service, accountId, [action], patient, origin, false, notice.appointmentId, undefined, undefined, notice.extra)
  if (problems.length > 0) {
    console.error(`[deposit] ${notice.template} for appointment ${notice.appointmentId} not sent: ${problems.join(' | ')}`)
    return false
  }
  return true
}

function firstWord(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? ''
}

/**
 * Sends the pay link for a visit just booked at the desk (the receptionist
 * says it in its own reply). Marks the visit as told, which is what earns
 * them a "we have received it" once they pay.
 */
export async function sendDepositLink(event: H3Event, service: any, origin: string, accountId: string, appointmentId: string, deposit: RequestedDeposit, chosen?: SendChannel): Promise<boolean> {
  const { data: appt } = await service.from('appointments').select('id, patient_id, clinic_id, starts_at').eq('id', appointmentId).eq('account_id', accountId).maybeSingle()
  if (!appt?.patient_id) return false
  const { data: patient } = await service.from('patients').select(PATIENT_COLUMNS).eq('id', appt.patient_id).maybeSingle()
  if (!patient) return false
  const channel = await noticeChannel(service, accountId, patient as PatientRow, chosen)
  const language = noticeLanguage(patient as PatientRow, channel)
  const [timeZone, region] = await Promise.all([clinicTimeZone(service, accountId, appt.clinic_id), accountRegionOf(service, accountId)])
  const currency = currencyForRegion(region)
  const visit = depositWhen(appt.starts_at, timeZone, language, region)
  const name = firstWord(patient.first_name)
  const intro = language === 'en' ? `Hi${name ? ` ${name}` : ''}, your visit on ${visit} is booked.` : `Hola${name ? ` ${name}` : ''}, tu cita del ${visit} está reservada.`
  const text = `${intro} ${depositLinkText({ amountCents: deposit.amountCents, link: deposit.payLink, dueAt: deposit.dueAt, timeZone, language, currency, region })}`
  const sent = await tellPatient(event, service, origin, accountId, patient as PatientRow, {
    template: 'pending',
    text,
    appointmentId,
    extra: { invoiceAmountOwed: formatMoney(deposit.amountCents, { currency }), invoicePayLink: deposit.payLink, depositVisitAt: appt.starts_at, depositDueAt: deposit.dueAt ?? undefined },
  }, channel)
  if (sent) await markLinkSent(service, appointmentId)
  return sent
}

/** The link reached them (by the desk's send or the receptionist's reply). */
export async function markLinkSent(service: any, appointmentId: string): Promise<void> {
  const { error } = await service.from('appointments').update({ deposit_link_sent_at: new Date().toISOString() }).eq('id', appointmentId)
  if (error) console.error(`[deposit] could not mark the link sent on ${appointmentId}:`, error.message)
}

interface DueRow {
  id: string
  account_id: string
  clinic_id: string | null
  patient_id: string
  starts_at: string
  created_at: string
  status: string
  deleted_at: string | null
  checked_in_at: string | null
  payment_due_at: string
  payment_reminded_at: string | null
  deposit_link_sent_at: string | null
  deposit_invoice_id: string | null
  appointment_type_id: string | null
}

interface InvoiceRow {
  id: string
  status: string
  total_cents: number | null
  pay_token: string | null
}

/** What each deadline in the diary needs now (see the top of this file). */
export async function runDueDeposits(event: H3Event, service: any, now = new Date()): Promise<{ id: string; outcome: string }[]> {
  const { data, error } = await service
    .from('appointments')
    .select('id, account_id, clinic_id, patient_id, starts_at, created_at, status, deleted_at, checked_in_at, payment_due_at, payment_reminded_at, deposit_link_sent_at, deposit_invoice_id, appointment_type_id')
    .not('payment_due_at', 'is', null)
    .order('payment_due_at')
    .limit(MAX_PER_TICK)
  if (error) throw new Error(`could not read deposit deadlines: ${error.message}`)
  const rows = (data ?? []) as DueRow[]
  if (rows.length === 0) return []

  const invoiceIds = [...new Set(rows.map((r) => r.deposit_invoice_id).filter((id): id is string => Boolean(id)))]
  const typeIds = [...new Set(rows.map((r) => r.appointment_type_id).filter((id): id is string => Boolean(id)))]
  const none = Promise.resolve({ data: [] })
  const [{ data: invoices }, { data: payments }, { data: types }] = await Promise.all([
    invoiceIds.length ? service.from('invoices').select('id, status, total_cents, pay_token').in('id', invoiceIds) : none,
    invoiceIds.length ? service.from('payments').select('invoice_id, amount_cents').in('invoice_id', invoiceIds) : none,
    typeIds.length ? service.from('appointment_types').select('id, deposit_reminder_hours').in('id', typeIds) : none,
  ])
  const invoiceOf = new Map(((invoices ?? []) as InvoiceRow[]).map((i) => [i.id, i]))
  const paidOf = new Map<string, number>()
  for (const p of (payments ?? []) as { invoice_id: string; amount_cents: number }[]) paidOf.set(p.invoice_id, (paidOf.get(p.invoice_id) ?? 0) + p.amount_cents)
  const reminderOf = new Map(((types ?? []) as { id: string; deposit_reminder_hours: number | null }[]).map((t) => [t.id, t.deposit_reminder_hours]))

  const origin = getRequestURL(event).origin
  const results: { id: string; outcome: string }[] = []
  for (const row of rows) {
    const invoice = row.deposit_invoice_id ? invoiceOf.get(row.deposit_invoice_id) : undefined
    const paidCents = row.deposit_invoice_id ? (paidOf.get(row.deposit_invoice_id) ?? 0) : 0
    const step = depositStep({
      status: row.status,
      deletedAt: row.deleted_at,
      checkedInAt: row.checked_in_at,
      createdAt: row.created_at,
      dueAt: row.payment_due_at,
      remindedAt: row.payment_reminded_at,
      // A deadline with no invoice behind it has nothing to wait for.
      invoiceStatus: invoice?.status ?? 'void',
      paidCents,
      reminderHours: row.appointment_type_id ? (reminderOf.get(row.appointment_type_id) ?? null) : null,
    }, now)
    if (step === 'wait') continue
    try {
      results.push({ id: row.id, outcome: await runOne(event, service, origin, row, step, invoice, paidCents, now) })
    } catch (err) {
      console.error(`[deposit] could not handle appointment ${row.id} (${step}):`, (err as Error)?.message ?? err)
      results.push({ id: row.id, outcome: 'failed' })
    }
  }
  return results
}

async function runOne(event: H3Event, service: any, origin: string, row: DueRow, step: 'paid' | 'gone' | 'release' | 'remind', invoice: InvoiceRow | undefined, paidCents: number, now: Date): Promise<string> {
  if (step === 'gone') {
    await service.from('appointments').update({ payment_due_at: null }).eq('id', row.id).eq('payment_due_at', row.payment_due_at)
    return 'cleared'
  }

  const readPatient = async (): Promise<PatientRow | null> => {
    const { data } = await service.from('patients').select(PATIENT_COLUMNS).eq('id', row.patient_id).maybeSingle()
    return (data as PatientRow | null) ?? null
  }

  if (step === 'paid') {
    // Claimed first: the deadline going is what stops a second tick.
    const { data: claimed } = await service.from('appointments').update({ payment_due_at: null, confirmation_status: 'confirmed' }).eq('id', row.id).eq('payment_due_at', row.payment_due_at).select('id')
    if (!(claimed ?? []).length) return 'taken'
    // Paid on the booking page itself: the page already said so.
    if (!row.deposit_link_sent_at && !row.payment_reminded_at) return 'paid'
    const patient = await readPatient()
    if (!patient) return 'paid'
    const channel = await noticeChannel(service, row.account_id, patient)
    const language = noticeLanguage(patient, channel)
    const [timeZone, region] = await Promise.all([clinicTimeZone(service, row.account_id, row.clinic_id), accountRegionOf(service, row.account_id)])
    const sent = await tellPatient(event, service, origin, row.account_id, patient, {
      template: 'paid',
      text: depositPaidText({ firstName: patient.first_name, visitAt: row.starts_at, timeZone, language, region }),
      appointmentId: row.id,
      extra: { depositVisitAt: row.starts_at },
    }, channel)
    return sent ? 'paid_told' : 'paid'
  }

  if (step === 'remind') {
    // Claimed first: a tick cut off after sending must not send again.
    const { data: claimed } = await service.from('appointments').update({ payment_reminded_at: now.toISOString() }).eq('id', row.id).is('payment_reminded_at', null).select('id')
    if (!(claimed ?? []).length) return 'taken'
    const owed = Math.max(0, (invoice?.total_cents ?? 0) - paidCents)
    const patient = await readPatient()
    if (!patient || !invoice?.pay_token || owed <= 0) return 'reminder_skipped'
    const link = `${origin}/api/pay/${invoice.pay_token}`
    const channel = await noticeChannel(service, row.account_id, patient)
    const language = noticeLanguage(patient, channel)
    const [timeZone, region] = await Promise.all([clinicTimeZone(service, row.account_id, row.clinic_id), accountRegionOf(service, row.account_id)])
    const currency = currencyForRegion(region)
    const sent = await tellPatient(event, service, origin, row.account_id, patient, {
      template: 'pending',
      text: depositReminderText({ firstName: patient.first_name, amountCents: owed, link, visitAt: row.starts_at, dueAt: row.payment_due_at, timeZone, language, currency, region }),
      appointmentId: row.id,
      extra: { invoiceAmountOwed: formatMoney(owed, { currency }), invoicePayLink: link, depositVisitAt: row.starts_at, depositDueAt: row.payment_due_at },
    }, channel)
    return sent ? 'reminded' : 'reminder_failed'
  }

  // release: decided again under the row's lock, against the invoice as it is now.
  const { data: released, error } = await service.rpc('release_unpaid_appointment', { p_appointment_id: row.id })
  if (error) throw new Error(error.message)
  if (released !== true) return 'kept'
  const patient = await readPatient()
  let told = false
  if (patient) {
    const channel = await noticeChannel(service, row.account_id, patient)
    const language = noticeLanguage(patient, channel)
    const [timeZone, region] = await Promise.all([clinicTimeZone(service, row.account_id, row.clinic_id), accountRegionOf(service, row.account_id)])
    told = await tellPatient(event, service, origin, row.account_id, patient, {
      template: 'released',
      text: depositReleasedText({ firstName: patient.first_name, visitAt: row.starts_at, timeZone, language, region }),
      appointmentId: row.id,
      extra: { depositVisitAt: row.starts_at },
    }, channel)
    const when = depositWhen(row.starts_at, timeZone, 'es', region)
    const by = channel === 'sms' ? 'por SMS' : channel === 'email' ? 'por correo' : 'por WhatsApp'
    const target: ReceptionistTarget = { kind: 'patient', patientId: row.patient_id, channel: 'whatsapp' }
    await noteInConversation(service, row.account_id, target, `Cita del ${when} cancelada automáticamente: el depósito no se pagó a tiempo. ${told ? `Se le ha avisado ${by}.` : `No se le ha podido avisar${channel ? ` ${by}` : ''}.`}`)
  }
  await afterUnattendedCancellation(service, origin, row.account_id, row.id, row.patient_id)
  return told ? 'released_told' : 'released'
}
