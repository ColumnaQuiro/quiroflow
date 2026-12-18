<script setup lang="ts">
// A NEW mandate: a GoCardless sign-up link the patient opens on their phone
// (server/api/gocardless/mandates/request). The Billing tab offers it only
// while they have no mandate that can collect -- a second one would be a
// second mandate. When they sign, the webhook pairs it with this patient and
// it shows above. `created` once a link exists, so the tab reloads its
// direct-debit state (the pending link, the mandates).
const props = defineProps<{
  patientId: string
  /** Whether they have any mandate at all, usable or not. */
  hasMandates: boolean
  /** When the link still waiting to be signed was made; null if there is none. */
  pendingSince: string | null
  contactBlocked?: boolean
}>()
const emit = defineEmits<{ created: [] }>()

const t = useT()
const { showToast } = useToast()
const { preference: lang } = useLang()

const link = ref<{ url: string; subject: string; text: string } | null>(null)
const busy = ref<'' | 'create' | 'email' | 'whatsapp'>('')
const fieldId = useId()

const pendingDay = computed(() => (props.pendingSince ? new Date(props.pendingSince).toLocaleDateString(uiLocaleTag(lang.value), { day: 'numeric', month: 'short' }) : ''))

async function open(fresh = false) {
  busy.value = 'create'
  try {
    const r = await useStaffFetch<{ url: string; subject: string; text: string }>('/api/gocardless/mandates/request', { method: 'POST', body: { patientId: props.patientId, fresh } })
    link.value = { url: r.url, subject: r.subject, text: r.text }
    emit('created')
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('The direct debit link could not be created. Try again.', 'No se pudo crear el enlace de domiciliación. Inténtalo de nuevo.'), 'error')
  } finally {
    busy.value = ''
  }
}

async function copy() {
  if (!link.value) return
  try {
    await navigator.clipboard.writeText(link.value.url)
    showToast(t('Direct debit link copied. Send it to the patient.', 'Enlace de domiciliación copiado. Envíaselo al paciente.'))
  } catch {
    showToast(t('Could not copy. Select the link and copy it by hand.', 'No se pudo copiar. Selecciona el enlace y cópialo a mano.'), 'error')
  }
}

// Through the patient's own Communications email and the Inbox's WhatsApp
// send, so the same guards apply: a minor's email is refused, and WhatsApp
// free text only goes inside its 24-hour window (its error says so).
async function send(channel: 'email' | 'whatsapp') {
  const l = link.value
  if (!l) return
  busy.value = channel
  try {
    if (channel === 'email') {
      await useStaffFetch(`/api/patients/${props.patientId}/send-email`, { method: 'POST', body: { subject: l.subject, body: l.text } })
    } else {
      await useStaffFetch('/api/whatsapp/inbox-send', { method: 'POST', body: { patientId: props.patientId, text: l.text } })
    }
    showToast(channel === 'email' ? t('Direct debit link sent by email', 'Enlace de domiciliación enviado por email') : t('Direct debit link sent by WhatsApp', 'Enlace de domiciliación enviado por WhatsApp'))
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('The link could not be sent. Copy it and send it another way.', 'No se pudo enviar el enlace. Cópialo y envíalo de otra forma.'), 'error', 10000)
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <div class="mt-3 border-t border-line-divider pt-3" data-cy="direct-debit-link">
    <template v-if="!hasMandates">
      <p class="text-[14px] font-semibold text-ink-900">{{ t('No direct debit', 'Sin domiciliación') }}</p>
    </template>
    <p class="mt-0.5 text-[12px] text-ink-muted2" data-cy="direct-debit-link-status">
      {{ pendingSince
        ? t(`Sign-up link sent ${pendingDay}, not signed yet.`, `Enlace enviado el ${pendingDay}, aún sin firmar.`)
        : t('Send the patient a link to set it up with their bank. Nothing to fill in here.', 'Envía al paciente un enlace para domiciliar el pago en su banco. Aquí no hay que rellenar nada.') }}
    </p>
    <div v-if="!link" class="mt-2 flex flex-wrap gap-2">
      <UiBtn variant="secondary" size="sm" :disabled="busy === 'create'" data-cy="direct-debit-link-open" @click="open(false)">
        {{ busy === 'create' ? t('Creating…', 'Creando…') : pendingSince ? t('Show sign-up link', 'Ver enlace') : t('Direct debit link', 'Enlace de domiciliación') }}
      </UiBtn>
    </div>
    <div v-else class="mt-2 rounded-ctl border border-line-divider bg-surface-subtle p-2.5" data-cy="direct-debit-link-panel">
      <label :for="`${fieldId}-ddLink`" class="block text-[11px] text-ink-muted">{{ t('Sign-up link (GoCardless)', 'Enlace de alta (GoCardless)') }}</label>
      <input :id="`${fieldId}-ddLink`" :value="link.url" readonly class="mt-0.5 w-full rounded-ctlSm border border-line-control bg-surface px-2 py-1 tabular-nums text-[12px]" data-cy="direct-debit-link-url" @focus="($event.target as HTMLInputElement).select()" />
      <div class="mt-2 flex flex-wrap gap-2">
        <UiBtn variant="secondary" size="sm" data-cy="direct-debit-link-copy" @click="copy">{{ t('Copy', 'Copiar') }}</UiBtn>
        <UiBtn variant="secondary" size="sm" :disabled="!!busy" data-cy="direct-debit-link-email" @click="send('email')">
          {{ busy === 'email' ? t('Sending…', 'Enviando…') : t('Send by email', 'Enviar por email') }}
        </UiBtn>
        <UiBtn v-if="!contactBlocked" variant="secondary" size="sm" :disabled="!!busy" data-cy="direct-debit-link-whatsapp" @click="send('whatsapp')">
          {{ busy === 'whatsapp' ? t('Sending…', 'Enviando…') : t('Send by WhatsApp', 'Enviar por WhatsApp') }}
        </UiBtn>
        <UiBtn variant="ghost" size="sm" :disabled="!!busy" :title="t('Closes this link and makes a new one', 'Anula este enlace y crea uno nuevo')" data-cy="direct-debit-link-new" @click="open(true)">
          {{ t('New link', 'Nuevo enlace') }}
        </UiBtn>
      </div>
    </div>
  </div>
</template>
