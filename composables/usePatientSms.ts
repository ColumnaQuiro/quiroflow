import type { Tables } from '~/types/database.types'
import { toE164Loose } from '~/utils/phone'

const CONSENT_SOURCES: Record<string, [string, string]> = {
  booking: ['online booking', 'reserva online'],
  form: ['patient form', 'formulario'],
  desk: ['front desk', 'recepción'],
}

/**
 * Whether a patient may be texted, for their record: `stoppedAt` is when they
 * answered STOP, or null. Nothing is texted to that number, whatever the
 * record's tick says, until they text START themselves (sms_opt_outs).
 * `enabled`: US clinics only.
 */
export function usePatientSms(patientId: () => string, enabled: () => boolean) {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const t = useT()
  const { preference } = useLang()
  const stoppedAt = ref<string | null>(null)

  watch(
    patientId,
    async (id) => {
      stoppedAt.value = null
      if (!enabled()) return
      const { data: numbers } = await supabase.from('patient_contact_numbers').select('number, country_code').eq('patient_id', id)
      const digits = (numbers ?? []).map((n) => toE164Loose(n.number, n.country_code)).filter((x): x is string => !!x)
      if (!digits.length) return
      const { data } = await supabase.from('sms_opt_outs').select('opted_out_at').eq('account_id', store.accountId!).in('phone_number', digits).order('opted_out_at').limit(1)
      if (patientId() === id) stoppedAt.value = data?.[0]?.opted_out_at ?? null
    },
    { immediate: true },
  )

  const day = (iso: string) => new Date(iso).toLocaleDateString(uiLocaleTag(preference.value), { day: 'numeric', month: 'short', year: 'numeric' })
  function consentLabel(p: Pick<Tables<'patients'>, 'sms_consent_at' | 'sms_consent_source'>): string {
    if (stoppedAt.value) return t(`Replied STOP on ${day(stoppedAt.value)}`, `Respondió STOP el ${day(stoppedAt.value)}`)
    if (!p.sms_consent_at) return t('Not agreed', 'No aceptado')
    // Nobody asked them, so it does not say they agreed (patients_sms_default).
    if (p.sms_consent_source === 'import' || p.sms_consent_source === 'default') return t('Yes, by default', 'Sí, por defecto')
    const source = CONSENT_SOURCES[p.sms_consent_source ?? '']
    return [t('Agreed', 'Aceptado'), day(p.sms_consent_at), source ? `· ${t(source[0], source[1])}` : ''].filter(Boolean).join(' ')
  }

  return { stoppedAt, consentLabel }
}
