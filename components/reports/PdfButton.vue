<script setup lang="ts">
import type { DateRange } from '~/composables/useDateRangePresets'

// "Download PDF" on every report and report page. What goes into the file is
// whatever inside `target` carries data-pdf-block (see utils/reportPdf.ts);
// the header states the filters, so a printed copy says what it is of.
const props = defineProps<{
  target: HTMLElement | null
  title: string
  range?: DateRange | null
  /** A single day, for reports about one day. */
  day?: string | null
  practitionerId?: string | null
  clinicId?: string | null
  /** Anything else the report is filtered by, already worded. */
  extra?: string[]
}>()

const emit = defineEmits<{ busy: [on: boolean] }>()
const t = useT()
const { formatShortDateYear } = useDates()
const exportsBlocked = useExportsBlocked()
const today = useClinicToday()
const store = useAccountStore()
const toast = useToast()
const { reportsPractitionerId } = useOwnScope()
const supabase = useSupabaseClient()
const busy = ref(false)
// What the last file held, for the e2e specs to read -- the bytes themselves
// are compressed and say little to a test.
const lastResult = ref('')

const dateLabel = (iso: string) => formatShortDateYear(`${iso}T00:00:00`)

async function nameOf(table: 'team_members' | 'clinics', id: string) {
  if (table === 'clinics') {
    const known = store.clinics.find((c) => c.id === id)
    if (known) return known.name
  }
  const { data } = table === 'clinics'
    ? await supabase.from('clinics').select('name').eq('id', id).maybeSingle()
    : await supabase.from('team_members').select('name:full_name').eq('id', id).maybeSingle()
  return (data as { name?: string } | null)?.name ?? '—'
}

async function lines() {
  const out: string[] = []
  const head = [store.accountName]
  if (props.range) head.push(`${dateLabel(props.range.from)} – ${dateLabel(props.range.to)}`)
  if (props.day) head.push(dateLabel(props.day))
  out.push(head.filter(Boolean).join(' · '))
  const who: string[] = []
  const practitioner = reportsPractitionerId.value ?? props.practitionerId
  if (reportsPractitionerId.value) who.push(t(`Only ${await nameOf('team_members', reportsPractitionerId.value)}'s figures`, `Solo los datos de ${await nameOf('team_members', reportsPractitionerId.value)}`))
  else who.push(practitioner ? await nameOf('team_members', practitioner) : t('All practitioners', 'Todos los profesionales'))
  who.push(props.clinicId ? await nameOf('clinics', props.clinicId) : t('All clinics', 'Todas las clínicas'))
  out.push([...who, ...(props.extra ?? [])].join(' · '))
  return out
}

function logoUrl() {
  const clinic = (props.clinicId && store.clinics.find((c) => c.id === props.clinicId)) || store.clinics.find((c) => c.logo_storage_path)
  return clinic?.logo_storage_path ? supabase.storage.from('clinic-logos').getPublicUrl(clinic.logo_storage_path).data.publicUrl : null
}

async function download() {
  if (!props.target || busy.value) return
  busy.value = true
  emit('busy', true)
  try {
    const stamp = props.day ?? (props.range ? props.range.to.slice(0, 7) : today.value)
    // utils/reportPdf pulls in pdf-lib and html-to-image, ~245 KB gzipped, so it
    // is fetched when the button is pressed, not with the page.
    const { downloadReportPdf, pdfFileName } = await import('~/utils/reportPdf')
    const result = await downloadReportPdf(props.target, {
      title: props.title,
      lines: await lines(),
      generatedBy: store.teamMember?.full_name ?? '',
      locale: regionalLocale(t('en-GB', 'es-ES')),
      logoUrl: logoUrl(),
      fileName: pdfFileName(props.title, stamp),
    })
    lastResult.value = JSON.stringify(result)
  } catch (e) {
    toast.showToast(t('The PDF could not be made: ', 'No se ha podido generar el PDF: ') + (e instanceof Error ? e.message : String(e)), 'error')
  } finally {
    busy.value = false
    emit('busy', false)
  }
}
</script>

<template>
  <!-- Icons only, named on hover (plugins/tooltip.client.ts): the PDF, and
       the ··· holding «Añadir a una página de informes» when this report has
       sections a page can take. -->
  <span class="inline-flex items-center gap-0.5" data-pdf-skip>
    <button
      type="button"
      data-cy="report-pdf"
      :data-pdf-result="lastResult"
      :disabled="busy || !target || exportsBlocked"
      :aria-label="busy ? t('Preparing…', 'Preparando…') : t('Download PDF', 'Descargar PDF')"
      :data-tip="busy ? t('Preparing…', 'Preparando…') : t('Download PDF', 'Descargar PDF')"
      class="flex h-9 w-9 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus disabled:opacity-50 touch:h-11 touch:w-11"
      @click="download"
    >
      <svg v-if="busy" class="h-4 w-4 animate-spin" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-opacity=".25" stroke-width="1.6" /><path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      <svg v-else width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
        <path d="M8 2.25V10M4.75 7 8 10l3.25-3" />
        <path d="M2.75 10.5v1.75a1.5 1.5 0 0 0 1.5 1.5h7.5a1.5 1.5 0 0 0 1.5-1.5V10.5" />
      </svg>
    </button>
    <ExportTrialTip />
    <ReportsAddToPageMenu :report="title" />
  </span>
</template>
