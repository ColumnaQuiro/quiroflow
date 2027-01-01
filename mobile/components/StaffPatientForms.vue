<script setup lang="ts">
// The patient's forms on the record (patient_docs): signed ones open to read,
// unsigned ones go to the patient on whichever channel they have, or are signed on this device
// at reception.
import { toE164 } from '../../utils/phone'

const props = defineProps<{
  patientId: string
  firstName: string
  /** For WhatsApp on this phone, when the clinic's own cannot send it. */
  sendTo: { number: string; country_code: string } | null
}>()
const supabase = useSupabaseClient()
const t = useT()

const receptionOpen = ref(false)
interface Doc { id: string; title: string; completed_at: string | null; cancelled_at: string | null; public_token: string | null; language: string | null }
const docs = ref<Doc[]>([])
const docsLoading = ref(true)
// Tapping a form opens what was answered and signed (DocViewSheet).
const viewDocId = ref<string | null>(null)
const docsError = ref('')
async function loadDocs() {
  const { data, error } = await supabase.from('patient_docs').select('id, title, completed_at, cancelled_at, public_token, language').eq('patient_id', props.patientId).order('created_at', { ascending: false })
  if (error) docsError.value = t('Could not load the forms.', 'No se han podido cargar los formularios.')
  docs.value = (data as unknown as Doc[]) ?? []
  docsLoading.value = false
}
onMounted(loadDocs)
const sending = ref<Doc | null>(null)
const digits = computed(() => (props.sendTo ? toE164(props.sendTo.number, props.sendTo.country_code) : null))
const { context } = usePractitionerContext()
const clinicName = computed(() => context.value?.accountName ?? '')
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
        <span v-else-if="d.cancelled_at" class="shrink-0 text-[13px] text-ink-muted">{{ t('Cancelled', 'Cancelado') }}</span>
        <button v-else-if="d.public_token" type="button" class="flex min-h-11 shrink-0 items-center text-[13px] text-ink-900 underline decoration-line-control underline-offset-4" data-cy="patient-form-send" @click="sending = d">
          {{ t('Not signed · Send', 'Sin firmar · Enviar') }}
        </button>
        <span v-else class="shrink-0 text-[13px] text-ink-muted">{{ t('Not signed', 'Sin firmar') }}</span>
      </li>
    </ul>
    <SendForm v-if="sending?.public_token" :patient-id="patientId" :first-name="firstName" :clinic-name="clinicName" :doc="{ id: sending.id, title: sending.title, language: sending.language, public_token: sending.public_token }" :phone-digits="digits" @sent="sending = null" @close="sending = null" />
    <DocViewSheet v-if="viewDocId" :doc-id="viewDocId" @close="viewDocId = null" />
    <ReceptionSetupSheet v-if="receptionOpen" :patient-id="patientId" @close="receptionOpen = false" />
  </RecordSection>
</template>
