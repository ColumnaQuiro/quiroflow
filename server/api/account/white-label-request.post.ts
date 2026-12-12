import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { deliverEmail } from '~/server/utils/resend'

// «Pedir mi app» on Settings › App de pacientes › White label: the clinic asks
// for its own app in the App Store and Google Play («App propia»).
//
// Nothing is charged here. The request is recorded on the account (the card
// then says «Solicitada», and a second request is refused) and QuiroFlow is
// emailed at the address that hears about new sign-ups and ops alerts, with
// who is asking and how to reach them. The clinic opens its own Apple and
// Google developer accounts; the 40 € a month start when the app is published,
// which is done by hand.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export default defineEventHandler(async (event) => {
  const body = await readBody<{ accepted?: boolean }>(event)
  if (body?.accepted !== true) {
    throw createError({ statusCode: 400, statusMessage: 'The developer accounts have to be accepted' })
  }
  const { teamMember } = await requireSettingsPermission(event, 'clinic_config')
  const service = serverSupabaseServiceRole<Database>(event)

  // Atomic: only the first request of an account sets it.
  const now = new Date().toISOString()
  const { data: claimed, error } = await service
    .from('accounts')
    .update({ patient_app_white_label_requested_at: now, patient_app_white_label_requested_by: teamMember.id } as never)
    .eq('id', teamMember.account_id)
    .is('patient_app_white_label_requested_at', null)
    .select('id, name, slug, owner_phone')
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  const account = (claimed as { id: string; name: string; slug: string; owner_phone: string | null }[] | null)?.[0]
  if (!account) {
    const { data: existing } = await service.from('accounts').select('patient_app_white_label_requested_at').eq('id', teamMember.account_id).maybeSingle()
    return { requestedAt: (existing as { patient_app_white_label_requested_at: string | null } | null)?.patient_app_white_label_requested_at ?? now, alreadyRequested: true }
  }

  const [{ data: member }, { data: sub }] = await Promise.all([
    service.from('team_members').select('full_name, user_id').eq('id', teamMember.id).maybeSingle(),
    service.from('subscriptions').select('plan_id, status, billing_interval, branding_addon').eq('account_id', account.id).maybeSingle(),
  ])
  const m = (member as { full_name: string | null; user_id: string | null } | null) ?? null
  let email: string | null = null
  if (m?.user_id) {
    const { data: authUser } = await service.auth.admin.getUserById(m.user_id)
    email = authUser?.user?.email ?? null
  }
  const s = (sub as { plan_id: string | null; status: string | null; billing_interval: string | null; branding_addon: boolean | null } | null) ?? null

  // Best-effort: the request is already recorded, and the platform's own
  // list of clinics shows it; an email that fails must not undo it.
  try {
    const config = useRuntimeConfig()
    const to = (config.opsAlertEmail as string) || (config.signupNotifyEmail as string)
    if (to) {
      const plan = s ? [s.plan_id, s.billing_interval, s.status, s.branding_addon ? '+ Marca propia' : ''].filter(Boolean).join(' · ') : 'sin suscripción'
      const lines = [
        `<b>${esc(account.name)}</b> pide su propia app (App propia, 40 € al mes desde que se publique).`,
        `Código de la clínica: ${esc(account.slug)}`,
        `Lo pide: ${esc(m?.full_name ?? '—')} · ${esc(email ?? '—')} · teléfono de la clínica ${esc(account.owner_phone ?? '—')}`,
        `Plan actual: ${esc(plan)}`,
        `Fecha: ${new Date(now).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })}`,
        'Ha aceptado que crea sus propias cuentas de desarrollador de Apple y de Google Play, y que QuiroFlow no las controla.',
      ]
      await deliverEmail({
        to,
        subject: `[QuiroFlow] App propia: ${account.name}`,
        html: lines.map((l) => `<p style="margin:0 0 10px;font-size:14px;color:#15171E">${l}</p>`).join(''),
      })
    }
  } catch (e: unknown) {
    console.error('[white-label-request] email failed', e instanceof Error ? e.message : e)
  }

  return { requestedAt: now, alreadyRequested: false }
})
