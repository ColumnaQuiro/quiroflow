import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { sendableEmailAddress } from '~/utils/emailAddress'
import { toE164, toE164Loose } from '~/utils/phone'
import { orderSendRoutes, sendPhoneDisplay, type SendBlocker, type SendRoute, type SendRoutes } from '~/utils/sendRoutes'
import { isUsNumber } from '~/utils/smsText'
import { activeSmsNumber } from './smsSend'

// Which ways a patient can be written to, for "Enviar" (utils/sendRoutes.ts).
//
// One answer for the dialog and, through the same rules, for the senders
// themselves: sms/send, whatsapp/send, inboxSend and send-email each check
// again before anything leaves, so a stale answer is refused, never sent.

type Client = SupabaseClient<Database>

export interface PatientRoutes extends SendRoutes {
  patientId: string
  firstName: string
  language: string | null
  /** The number a text goes to, as sendSms takes it. Only set where the clinic sends texts. */
  smsPhone: string | null
}

export interface RouteOptions {
  /**
   * 'person': somebody at the desk writing to this one patient.
   * 'list': one of many, so "do not contact" stops it.
   * 'marketing': a list that is advertising (Recalls, unfinished plans). Email
   *   only to who agreed to it, and never a text: the clinics' numbers are
   *   approved for notices about visits, not for advertising.
   * 'automatic': a confirmation. A text needs their own agreement, and having
   *   texted the clinic is not enough.
   * 'document': their own receipt, factura or history. The email on a child's
   *   record is a parent's, and theirs is the receipt.
   */
  as: 'person' | 'list' | 'marketing' | 'automatic' | 'document'
}

/** Whether the clinic can send WhatsApp at all. */
export async function clinicHasWhatsApp(service: Client, accountId: string): Promise<boolean> {
  const { data: account } = await service.from('accounts').select('whatsapp_phone_number_id, whatsapp_access_token').eq('id', accountId).maybeSingle()
  await withMessagingTokens(accountId, account)
  return Boolean(account?.whatsapp_phone_number_id && account.whatsapp_access_token)
}

/**
 * The routes of each patient. `reader` decides who exists -- the caller's own
 * client, so their patient scope holds -- and `service` reads what their role
 * may not: the clinic's number and who answered STOP. At most 200 at a time.
 */
export async function patientSendRoutes(reader: Client, service: Client, accountId: string, patientIds: string[], { as }: RouteOptions): Promise<PatientRoutes[]> {
  if (!patientIds.length) return []
  const [{ data: patients, error }, whatsapp, smsNumber] = await Promise.all([
    reader
      .from('patients')
      .select('id, first_name, email, preferred_language, is_minor, do_not_contact, sms_consent_at, marketing_channels, confirmation_channel')
      .in('id', patientIds)
      .eq('account_id', accountId),
    clinicHasWhatsApp(service, accountId),
    as === 'marketing' ? null : activeSmsNumber(service, accountId),
  ])
  if (error) throw createError({ statusCode: 500, statusMessage: 'Could not read how to reach the patient' })
  const ids = (patients ?? []).map((p) => p.id)
  if (!ids.length) return []

  const [{ data: numbers, error: numbersError }, { data: wrote }] = await Promise.all([
    service.from('patient_contact_numbers').select('patient_id, number, country_code, is_whatsapp').in('patient_id', ids).order('created_at'),
    smsNumber && as === 'person'
      ? service.from('whatsapp_messages').select('patient_id, phone_number').eq('account_id', accountId).eq('channel', 'sms').eq('direction', 'inbound').in('patient_id', ids).order('created_at', { ascending: false }).limit(1000)
      : Promise.resolve({ data: [] as { patient_id: string | null; phone_number: string | null }[] }),
  ])
  // The phone each one is texted at: the one they last texted from, or their first US one.
  const marked = (id: string) => (numbers ?? []).filter((n) => n.patient_id === id).sort((a, b) => Number(b.is_whatsapp) - Number(a.is_whatsapp))
  const lastWrote = (id: string) => (wrote ?? []).find((m) => m.patient_id === id)?.phone_number ?? null
  const smsTo = new Map<string, string>()
  if (smsNumber) {
    for (const id of ids) {
      const to = lastWrote(id) ?? marked(id).map((n) => toE164Loose(n.number, n.country_code)).find((d) => !!d && isUsNumber(d))
      if (to && isUsNumber(to)) smsTo.set(id, to)
    }
  }
  const { data: stopped, error: stoppedError } = smsTo.size
    ? await service.from('sms_opt_outs').select('phone_number').eq('account_id', accountId).in('phone_number', [...new Set(smsTo.values())])
    : { data: [], error: null }
  // As the senders read it: a STOP that cannot be checked is a STOP.
  if (numbersError || stoppedError) throw createError({ statusCode: 500, statusMessage: 'Could not read how to reach the patient' })
  const stops = new Set((stopped ?? []).map((s) => s.phone_number))

  return (patients ?? []).map((p) => {
    const wide: SendBlocker | null = p.is_minor ? 'minor' : null
    const listStop: SendBlocker | null = p.do_not_contact && as !== 'person' ? 'do_not_contact' : null
    const routes: SendRoute[] = []

    if (smsNumber) {
      const to = smsTo.get(p.id) ?? null
      const blocker: SendBlocker | null =
        wide ?? (p.do_not_contact ? 'do_not_contact' : !to ? 'no_us_phone' : stops.has(to) ? 'stopped' : !p.sms_consent_at && !lastWrote(p.id) ? 'no_consent' : null)
      routes.push({ channel: 'sms', to: to ? sendPhoneDisplay(to) : null, blocker })
    }
    if (whatsapp) {
      // The one marked for WhatsApp, or the oldest: the senders' own choice.
      const first = marked(p.id)[0]
      const to = first ? toE164(first.number, first.country_code) : null
      routes.push({ channel: 'whatsapp', to: to ? sendPhoneDisplay(to) : null, blocker: wide ?? listStop ?? (to ? null : 'no_phone') })
    }
    const email = sendableEmailAddress(p.email)
    routes.push({
      channel: 'email',
      to: email,
      blocker: (as === 'document' ? null : wide) ?? listStop ?? (!email ? 'no_email' : as === 'marketing' && !(p.marketing_channels ?? []).includes('email') ? 'no_marketing' : null),
    })
    return { patientId: p.id, firstName: p.first_name ?? '', language: p.preferred_language ?? null, smsPhone: smsTo.get(p.id) ?? null, ...orderSendRoutes(routes, p.confirmation_channel) }
  })
}
