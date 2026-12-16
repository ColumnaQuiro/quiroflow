<script setup lang="ts">
import { importedNoteSource } from '../utils/patientTimeline'

const props = defineProps<{ patientId: string; patientName: string }>()
const emit = defineEmits<{ close: [] }>()

interface LogRow { id: string; action: string; note: string | null; created_at: string; external_reference: string | null }

const supabase = useSupabaseClient()
const t = useT()

const rows = ref<LogRow[]>([])
const loading = ref(true)

onMounted(async () => {
  const { data } = await supabase
    .from('contact_log')
    .select('id, action, note, created_at, external_reference')
    .eq('patient_id', props.patientId)
    .order('created_at', { ascending: false })
  rows.value = data ?? []
  loading.value = false
})

const actionLabels = computed<Record<string, string>>(() => ({
  sent_whatsapp: t('WhatsApp sent', 'WhatsApp enviado'),
  called_no_answer: t('Called, no answer', 'Llamado, sin respuesta'),
  called_left_message: t('Left a message', 'Se dejó un mensaje'),
  booked: t('Booked', 'Reservado'),
  other: t('Contacted', 'Contactado'),
}))

// History imported from the clinic's previous software is not something
// anyone here did (utils/patientTimeline.ts, importedNoteSource).
function label(row: LogRow) {
  const source = importedNoteSource(row)
  if (source) return t(`Note from ${source}`, `Nota de ${source}`)
  return actionLabels.value[row.action] ?? row.action
}

function fullDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
</script>

<template>
  <UiModal :title="`${t('Contact history', 'Historial de contacto')} — ${patientName}`" size="sm" flush @close="emit('close')">
    <div v-if="loading" class="divide-y divide-line-row">
      <div v-for="i in 4" :key="i" class="space-y-1.5 px-6 py-2.5">
        <UiSkeleton class="h-3.5 w-32 rounded-ctlSm" />
        <UiSkeleton class="h-3 w-20 rounded-ctlSm" />
      </div>
    </div>
    <p v-else-if="rows.length === 0" class="px-6 py-6 text-center text-[13px] text-ink-faint">{{ t('No contact history yet.', 'Aún no hay historial de contacto.') }}</p>
    <ul v-else class="divide-y divide-line-row">
      <li v-for="row in rows" :key="row.id" class="px-6 py-2.5">
        <p class="text-[13px] font-normal text-ink-700">{{ label(row) }}</p>
        <p v-if="row.note" class="mt-0.5 whitespace-pre-line break-words text-[12px] text-ink-muted2">{{ row.note }}</p>
        <p class="mt-0.5 text-[11.5px] text-ink-faint">{{ fullDate(row.created_at) }}</p>
      </li>
    </ul>
  </UiModal>
</template>
