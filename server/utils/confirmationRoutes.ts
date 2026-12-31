import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { channelsForPatient } from '~/utils/channels'
import type { SendChannel, SendRoute } from '~/utils/sendRoutes'
import { contactableTutor } from './minorTutor'
import { patientSendRoutes } from './patientSendRoutes'

// The "por SMS ▾" beside "Enviar confirmación": the channels a confirmation to
// this patient can go on, and the one it goes on if nobody touches it -- the
// answer sendForPurpose (appointmentNotifications.ts) works out by itself.

type Client = SupabaseClient<Database>

export async function confirmationRoutes(reader: Client, service: Client, accountId: string, patientId: string): Promise<{ routes: SendRoute[]; preferred: SendChannel | null }> {
  const none = { routes: [] as SendRoute[], preferred: null }
  const [{ data: patient }, { data: account }] = await Promise.all([
    reader.from('patients').select('id, is_minor, do_not_contact, confirmation_channel').eq('id', patientId).eq('account_id', accountId).maybeSingle(),
    service
      .from('accounts')
      .select('appointment_confirmation_enabled, appointment_confirmation_channels, email_confirmation_subject, email_confirmation_body, whatsapp_confirmation_template_name')
      .eq('id', accountId)
      .maybeSingle(),
  ])
  if (!patient) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })
  if (!account || patient.do_not_contact) return none

  // A minor's goes to their guardian, on the guardian's own phone and email.
  const recipientId = patient.is_minor ? (await contactableTutor(service, patientId))?.id : patientId
  if (!recipientId) return none
  const [reach] = await patientSendRoutes(service, service, accountId, [recipientId], { as: 'automatic' })
  if (!reach) return none

  const routes = reach.routes.map((r): SendRoute => {
    if (r.blocker) return r
    if (r.channel === 'whatsapp' && !account.whatsapp_confirmation_template_name) return { ...r, blocker: 'no_template' }
    if (r.channel === 'email' && !(account.email_confirmation_subject && account.email_confirmation_body)) return { ...r, blocker: 'no_text' }
    return r
  })
  const works = (channel: SendChannel) => routes.some((r) => r.channel === channel && !r.blocker)
  const on = account.appointment_confirmation_enabled ? (account.appointment_confirmation_channels ?? []) : []
  const auto = channelsForPatient(on, patient.confirmation_channel, { whatsapp: works('whatsapp'), email: works('email'), sms: works('sms') })
  const preferred = (auto as string[]).find((c): c is SendChannel => (c === 'sms' || c === 'whatsapp' || c === 'email') && works(c)) ?? null
  return { routes: [...routes].sort((a, b) => Number(!!a.blocker) - Number(!!b.blocker)), preferred }
}
