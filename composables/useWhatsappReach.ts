// Whether WhatsApp messages are reaching this conversation's patient or
// number: the time they stopped, or null. The rule lives in the database
// (20261203094258_whatsapp_unreachable.sql) -- a 131026 "undeliverable" on a
// message we sent, or two or more typed on the clinic's phone that never got
// past one grey tick, at a clinic whose phone messages normally do. This only
// asks it.
//
// A patient is asked by id, through the computed field on patients, so the
// number checked is the one we last wrote to them on; a conversation with
// somebody who is not a patient is asked by its number. A visit's window
// passes the visit too (`appointmentId`): the answer then comes with
// everything else it reads on opening (useAppointmentOpen), not as a request
// of its own.
//
// Shared by web and the staff app (mobile/ auto-imports this directory), so
// no `~/` imports here: `~` is mobile/ over there.
export function useWhatsappReach(target: () => { accountId: string | null | undefined; patientId?: string | null; phone?: string | null; appointmentId?: string | null }) {
  const supabase = useSupabaseClient()
  const open = useAppointmentOpen()
  const unreachableSince = ref<string | null>(null)
  let seq = 0

  async function load() {
    const { accountId, patientId, phone, appointmentId } = target()
    const mine = ++seq
    if (!accountId || (!patientId && !phone)) {
      unreachableSince.value = null
      return
    }
    let since: string | null = null
    if (patientId && appointmentId) {
      const data = await open.load(appointmentId).catch(() => null)
      since = data?.patient?.whatsapp_unreachable_since ?? null
    } else if (patientId) {
      const { data } = await supabase.from('patients').select('whatsapp_unreachable_since').eq('id', patientId).maybeSingle()
      since = (data as { whatsapp_unreachable_since?: string | null } | null)?.whatsapp_unreachable_since ?? null
    } else if (phone) {
      const { data } = await supabase.rpc('whatsapp_number_unreachable_since', { p_account_id: accountId, p_phone: phone.replace(/\D/g, '') })
      since = (data as string | null) ?? null
    }
    // A slower answer for the previous conversation must not land on this one.
    if (mine === seq) unreachableSince.value = since
  }

  watch(
    () => {
      const v = target()
      return `${v.accountId ?? ''}|${v.patientId ?? ''}|${v.phone ?? ''}|${v.appointmentId ?? ''}`
    },
    () => load().catch((e) => console.error('whatsapp reach: check failed', e)),
    { immediate: true },
  )

  return { unreachableSince, reload: load }
}

/**
 * The warning, in words, for wherever it is shown: what is happening, the
 * likeliest reason, and what to do about it.
 */
export function whatsappUnreachableText(since: string, t: (en: string, es: string) => string, timeZone?: string) {
  const day = new Date(since).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'long', timeZone })
  return {
    title: t(`WhatsApp messages haven't been reaching them since ${day}`, `No le están llegando los WhatsApp desde el ${day}`),
    detail: t(
      "Usually they need to open WhatsApp and accept its updated terms, or update the app -- until then they get nothing, not even a notification. It can also be a number without WhatsApp. Give them a call.",
      'Normalmente tiene que abrir WhatsApp y aceptar las nuevas condiciones, o actualizar la app: hasta entonces no le llega nada, ni el aviso. También puede ser un número sin WhatsApp. Llámale.',
    ),
    short: t("WhatsApp isn't reaching them -- call", 'No le llegan los WhatsApp: llámale'),
  }
}
