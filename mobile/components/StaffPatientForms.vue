<script setup lang="ts">
// The patient's forms on the record (patient_docs): signed ones open to read,
// unsigned ones go to the patient by WhatsApp, or are signed on this device
// at reception.
import { toE164 } from '../../utils/phone'

const props = defineProps<{
  patientId: string
  /** The number a form is sent to; null for somebody who gets no messages. */
  sendTo: { number: string; country_code: string } | null
}>()
const supabase = useSupabaseClient()
const config = useRuntimeConfig()
const t = useT()

const receptionOpen = ref(false)
interface Doc { id: string; title: string; completed_at: string | null; public_token: string | null }
const docs = ref<Doc[]>([])
const docsLoading = ref(true)
// Tapping a form opens what was answered and signed (DocViewSheet).
const viewDocId = ref<string | null>(null)
const docsError = ref('')
async function loadDocs() {
  const { data, error } = await supabase.from('patient_docs').select('id, title, completed_at, public_token').eq('patient_id', props.patientId).order('created_at', { ascending: false })
  if (error) docsError.value = t('Could not load the forms.', 'No se han podido cargar los formularios.')
  docs.value = (data as unknown as Doc[]) ?? []
  docsLoading.value = false
}
onMounted(loadDocs)
// The web's own send path for a form (DocsTab.sendViaWhatsApp): its public
// link in a wa.me message from the phone's WhatsApp. The link points at the
// deployed app, not at the WebView's own origin.
const docSendDigits = computed(() => (props.sendTo ? toE164(props.sendTo.number, props.sendTo.country_code) : null))
function sendDoc(doc: Doc) {
  if (!doc.public_token || !docSendDigits.value) return
  const link = `${(config.public as { apiBase?: string }).apiBase ?? ''}/doc/${doc.public_token}`
  const message = `${t('Hi! Please complete this document:', '¡Hola! Por favor completa este documento:')} ${link}`
  const url = `https://wa.me/${docSendDigits.value}?text=${encodeURIComponent(message)}`
  openWhenReady(async () => url)
}
</script>

<template>
  <RecordSection :title="t('Forms', 'Formularios')" :action="t('Sign at reception', 'Firmar en recepción')" action-cy="patient-reception" data-cy="patient-forms" @action="receptionOpen = true">
    <div v-if="docsLoading" class="mt-2 space-y-2">
      <UiSkeleton class="h-4 w-full rounded-ctlSm" />
      <UiSkeleton class="h-4 w-full rounded-ctlSm" />
    </div>
    <p v-else-if="docsError" class="mt-1.5 text-[13px] text-danger-text">{{ docsError }}</p>
    <p v-else-if="docs.length === 0" class="mt-1.5 text-[13px] text-ink-faint">{{ t('No forms yet.', 'Aún no hay formularios.') }}</p>
    <ul v-else class="mt-1">
      <li v-for="d in docs" :key="d.id" class="flex items-center gap-3 border-t border-line-divider first:border-t-0">
        <button type="button" class="min-h-11 min-w-0 flex-1 truncate text-left text-[14px] text-ink-900 active:opacity-60" data-cy="patient-form-open" @click="viewDocId = d.id">{{ d.title }}</button>
        <span v-if="d.completed_at" class="shrink-0 text-[13px] text-ink-muted">{{ t('Signed', 'Firmado') }}</span>
        <button v-else-if="docSendDigits && d.public_token" type="button" class="flex min-h-11 shrink-0 items-center text-[13px] text-ink-900 underline decoration-line-control underline-offset-4" data-cy="patient-form-send" @click="sendDoc(d)">
          {{ t('Not signed · Send', 'Sin firmar · Enviar') }}
        </button>
        <span v-else class="shrink-0 text-[13px] text-ink-muted">{{ t('Not signed', 'Sin firmar') }}</span>
      </li>
    </ul>
    <DocViewSheet v-if="viewDocId" :doc-id="viewDocId" @close="viewDocId = null" />
    <ReceptionSetupSheet v-if="receptionOpen" :patient-id="patientId" @close="receptionOpen = false" />
  </RecordSection>
</template>
