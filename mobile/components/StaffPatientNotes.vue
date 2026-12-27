<script setup lang="ts">
// The patient's visit notes, newest visit first, on the record's Clinical
// tab: each opens in full and can be corrected there (StaffNoteSheet), and
// the whole history as a PDF, as on the web's Clinical tab. Only for a role
// with visit_notes_access (the page decides, and RLS says the same).
import { visitNotePreview } from '../../utils/visitNote'

const props = defineProps<{ patientId: string }>()
const supabase = useSupabaseClient()
const t = useT()
const { showToast } = useToast()
const { formatShortDateYear } = useDates()
const { preference: lang } = useLang()

interface Row {
  id: string
  body: string
  created_at: string
  appointments: { starts_at: string; appointment_types: { name: string } | null } | null
}
const notes = ref<Row[]>([])
const loading = ref(true)
const failed = ref(false)
const showAll = ref(false)
const PREVIEW_COUNT = 4
const shown = computed(() => (showAll.value ? notes.value : notes.value.slice(0, PREVIEW_COUNT)))
const openId = ref<string | null>(null)

async function load() {
  failed.value = false
  const { data, error } = await supabase
    .from('visit_notes')
    .select('id, body, created_at, appointments!inner(starts_at, patient_id, appointment_types(name))')
    .eq('appointments.patient_id', props.patientId)
  failed.value = !!error
  const at = (n: Row) => n.appointments?.starts_at ?? n.created_at
  notes.value = ((data as unknown as Row[] | null) ?? []).sort((a, b) => at(b).localeCompare(at(a)) || b.created_at.localeCompare(a.created_at))
  loading.value = false
}
onMounted(load)

// The server keeps the export in the patient's access log.
const preparing = ref(false)
async function downloadHistory() {
  if (preparing.value) return
  preparing.value = true
  try {
    const blob = await useStaffFetch<Blob>(`/api/patients/${props.patientId}/clinical-history?lang=${lang.value === 'es' ? 'es' : 'en'}`, { responseType: 'blob' })
    const result = await shareReportFile(blob, `${t('clinical-history', 'historial-clinico')}.pdf`, 'application/pdf')
    const note = shareReportMessage(result, t)
    if (note) showToast(note, result.ok ? 'success' : 'error')
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? t('Could not prepare the history.', 'No se pudo preparar el historial.'), 'error')
  } finally {
    preparing.value = false
  }
}
</script>

<template>
  <RecordSection :title="t('Visit notes', 'Notas de visita')" :action="notes.length ? (preparing ? t('Preparing…', 'Preparando…') : t('Download PDF', 'Descargar PDF')) : undefined" action-cy="clinical-history-pdf" data-cy="patient-notes" @action="downloadHistory">
    <div v-if="loading" class="mt-2 space-y-2"><UiSkeleton v-for="i in 2" :key="i" class="h-9 rounded-ctlSm" /></div>
    <p v-else-if="failed" class="mt-1.5 text-[13px] text-danger-text">
      {{ t('Could not load the notes.', 'No se han podido cargar las notas.') }}
      <button type="button" class="min-h-11 underline underline-offset-[3px]" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <p v-else-if="!notes.length" class="mt-1.5 text-[13px] text-ink-faint">{{ t('No visit notes yet.', 'Aún no hay notas de visita.') }}</p>
    <template v-else>
      <ul class="mt-1">
        <li v-for="n in shown" :key="n.id" class="border-t border-line-divider first:border-t-0">
          <button type="button" class="flex min-h-[52px] w-full flex-col justify-center py-2 text-left active:opacity-60" data-cy="patient-note" @click="openId = n.id">
            <span class="w-full truncate text-[13px] text-ink-muted">{{ [formatShortDateYear(n.appointments?.starts_at ?? n.created_at), n.appointments?.appointment_types?.name].filter(Boolean).join(' · ') }}</span>
            <span class="line-clamp-2 text-[14px] leading-snug text-ink-900">{{ visitNotePreview(n.body) }}</span>
          </button>
        </li>
      </ul>
      <button v-if="notes.length > PREVIEW_COUNT" type="button" class="-mb-2 flex h-11 items-center text-[13px] text-ink-900 underline decoration-line-control underline-offset-4" data-cy="patient-notes-all" @click="showAll = !showAll">
        {{ showAll ? t('Fewer', 'Menos') : t(`All ${notes.length} notes`, `Las ${notes.length} notas`) }}
      </button>
    </template>
    <StaffNoteSheet v-if="openId" :note-id="openId" @changed="load" @close="openId = null" />
  </RecordSection>
</template>
