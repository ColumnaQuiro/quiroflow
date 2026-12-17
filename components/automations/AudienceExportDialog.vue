<script setup lang="ts">
import type { AudienceSource } from '~/composables/useAudiencePatients'
import type { AudiencePatientRow, AudienceReason } from '~/utils/automationAudienceList'
import { saveSheetFile, sheetCsv, sheetXlsx, type SheetCell } from '~/utils/spreadsheetFile'

// "Exportar pacientes": the group's list as it is right now, as a file --
// only the recipients, or with whoever is left out and a column saying why.
//
// A file of patients' personal details leaves the app here, so it takes the
// "Datos" permission (data_admin) on top of Communication, which the server
// checks again, and every download is written to the access log like the
// Patients list's own export (pages/patients/index.vue): who, when, how many.

type Pair = readonly [string, string]
type ColumnKey = 'name' | 'phone' | 'email' | 'lastVisit' | 'nextVisit' | 'practitioner' | 'marketing' | 'channel' | 'tags' | 'balance' | 'reason'

const props = defineProps<{ source: AudienceSource; counts?: { receive: number; left_out: number } | null }>()
const emit = defineEmits<{ close: [] }>()
const t = useT()
const exportsBlocked = useExportsBlocked()
const today = useClinicToday()
const say = (p: Pair) => t(p[0], p[1])
const { can } = usePermission()
const logAccess = useAccessLog()
const { fetchForExport, fetchPage } = useAudiencePatients(() => props.source)
const allowed = computed(() => can('data_admin'))

const COLUMNS: { key: ColumnKey; label: Pair; on: boolean }[] = [
  { key: 'name', label: ['Full name', 'Nombre y apellidos'], on: true },
  { key: 'phone', label: ['Phone', 'Teléfono'], on: true },
  { key: 'email', label: ['Email', 'Email'], on: true },
  { key: 'lastVisit', label: ['Last visit', 'Última visita'], on: true },
  { key: 'nextVisit', label: ['Next appointment', 'Próxima cita'], on: true },
  { key: 'practitioner', label: ['Usual practitioner', 'Profesional habitual'], on: true },
  { key: 'marketing', label: ['Accepts marketing', 'Acepta comerciales'], on: true },
  { key: 'channel', label: ['Reaches them by', 'Le llegará por'], on: false },
  { key: 'tags', label: ['Tags', 'Etiquetas'], on: false },
  { key: 'balance', label: ['Balance', 'Saldo'], on: false },
  { key: 'reason', label: ['Why they are in', 'Por qué está'], on: false },
]
const REASONS: Record<AudienceReason, Pair> = {
  filters: ['Meets the conditions', 'Cumple las condiciones'],
  audience: ['In the list or segment', 'Está en la lista o segmento'],
  picked: ['Chosen by hand', 'Elegido a mano'],
  do_not_contact: ['Left out: marked "do not contact"', 'Fuera: marcado «no contactar»'],
  minor: ['Left out: a minor', 'Fuera: menor de edad'],
  not_consented: ['Left out: no marketing consent', 'Fuera: sin consentimiento comercial'],
}

const who = ref<'receive' | 'all'>('receive')
const format = ref<'xlsx' | 'csv'>('xlsx')
const chosen = ref<Set<ColumnKey>>(new Set(COLUMNS.filter((c) => c.on).map((c) => c.key)))
function toggle(key: ColumnKey) {
  const next = new Set(chosen.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  chosen.value = next
}
// Left out without saying why would be a list of people not getting it, unexplained.
watch(who, (w) => {
  if (w === 'all') chosen.value = new Set([...chosen.value, 'reason'])
})

// The counts, from the caller when it has them, else one read.
const known = ref(props.counts ?? null)
onMounted(async () => {
  if (known.value) return
  try {
    known.value = (await fetchPage({ tab: 'receive', q: '', page: 1, pageSize: 10 })).counts
  } catch {
    known.value = null
  }
})
const howMany = computed(() => (known.value ? (who.value === 'all' ? known.value.receive + known.value.left_out : known.value.receive) : null))

const busy = ref(false)
const failed = ref(false)
function day(iso: string | null | undefined) {
  return iso ? iso.slice(0, 10) : ''
}
function cell(row: AudiencePatientRow, key: ColumnKey): SheetCell {
  switch (key) {
    case 'name':
      return row.name
    case 'phone':
      return row.phone ?? ''
    case 'email':
      return row.email ?? ''
    case 'lastVisit':
      return day(row.lastVisitAt)
    case 'nextVisit':
      return day(row.nextVisitAt)
    case 'practitioner':
      return row.practitioner ?? ''
    case 'marketing':
      return row.marketing.length ? row.marketing.join(', ') : t('No', 'No')
    case 'channel':
      return row.channel === 'whatsapp' ? 'WhatsApp' : row.channel === 'email' ? 'Email' : row.channel === 'none' ? t('No contact', 'Sin contacto') : ''
    case 'tags':
      return (row.tags ?? []).join('; ')
    case 'balance':
      // A number, not formatMoney: the spreadsheet does its own formatting.
      return typeof row.balanceCents === 'number' ? row.balanceCents / 100 : ''
    case 'reason':
      return say(REASONS[row.reason])
  }
}

async function download() {
  if (!allowed.value || busy.value || !chosen.value.size) return
  busy.value = true
  failed.value = false
  try {
    const rows = await fetchForExport(who.value)
    const columns = COLUMNS.filter((c) => chosen.value.has(c.key))
    const table: SheetCell[][] = [columns.map((c) => say(c.label)), ...rows.map((r) => columns.map((c) => cell(r, c.key)))]
    const stamp = today.value
    const name = t('automation-patients', 'pacientes-automatizacion')
    const blob = format.value === 'xlsx' ? await sheetXlsx(table, t('Patients', 'Pacientes')) : sheetCsv(table)
    saveSheetFile(blob, `${name}-${stamp}.${format.value}`)
    logAccess('export', null, { export: 'automation_audience', rows: rows.length, left_out: who.value === 'all', format: format.value })
    emit('close')
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}

const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))
const titleId = `audience-export-${Math.random().toString(36).slice(2, 9)}`
const FORMATS = Array.of<'xlsx' | 'csv'>('xlsx', 'csv')
const RADIO = 'flex w-full items-center gap-2.5 rounded-ctl border px-3 py-2.5 text-left text-[13px] touch:min-h-11'
</script>

<template>
  <div class="fixed inset-0 z-[60] flex items-end justify-center bg-scrim/40 p-4 sm:items-center" v-backdrop-close="() => emit('close')">
    <div ref="panel" role="dialog" aria-modal="true" :aria-labelledby="titleId" data-test="audience-export" class="max-h-full w-full max-w-[580px] overflow-y-auto rounded-card border border-line bg-surface shadow-popover">
      <div class="flex items-start justify-between gap-3 px-5 pb-1.5 pt-5">
        <div class="flex flex-col gap-1">
          <h2 :id="titleId" class="text-[18px] font-semibold text-ink-900">{{ t('Export patients', 'Exportar pacientes') }}</h2>
          <p class="text-[12.5px] text-ink-muted">{{ t("This automation's list as it is right now.", 'La lista de esta automatización tal como está ahora mismo.') }}</p>
        </div>
        <button type="button" class="flex h-8 w-8 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle touch:h-11 touch:w-11" :aria-label="t('Close', 'Cerrar')" @click="emit('close')"><UiCloseIcon /></button>
      </div>

      <div class="flex flex-col gap-4 px-5 pb-5 pt-3.5">
        <div class="flex flex-col gap-1.5">
          <span :id="`${titleId}-who`" class="text-[13px] font-normal text-ink-900">{{ t('Who', 'Quiénes') }}</span>
          <div role="radiogroup" :aria-labelledby="`${titleId}-who`" class="flex flex-col gap-1.5">
            <button type="button" role="radio" :aria-checked="who === 'receive'" data-test="audience-export-receive" :class="[RADIO, who === 'receive' ? 'border-brand-tintBorder bg-brand-tint' : 'border-line bg-surface']" @click="who = 'receive'">
              <span class="h-[18px] w-[18px] shrink-0 rounded-full" :class="who === 'receive' ? 'border-[5px] border-brand' : 'border-[1.5px] border-line-control'" aria-hidden="true" />
              <span class="flex-1">{{ t('Only those who will receive it', 'Solo quienes lo recibirán') }}</span>
              <span class="tabular-nums">{{ known?.receive ?? '…' }}</span>
            </button>
            <button type="button" role="radio" :aria-checked="who === 'all'" data-test="audience-export-all" :class="[RADIO, who === 'all' ? 'border-brand-tintBorder bg-brand-tint' : 'border-line bg-surface']" @click="who = 'all'">
              <span class="h-[18px] w-[18px] shrink-0 rounded-full" :class="who === 'all' ? 'border-[5px] border-brand' : 'border-[1.5px] border-line-control'" aria-hidden="true" />
              <span class="flex-1">{{ t('Also those left out, with a column saying why', 'También los que se quedan fuera, con una columna que dice por qué') }}</span>
              <span class="tabular-nums">{{ known ? known.receive + known.left_out : '…' }}</span>
            </button>
          </div>
        </div>

        <div class="flex flex-col gap-1.5">
          <span :id="`${titleId}-format`" class="text-[13px] font-normal text-ink-900">{{ t('Format', 'Formato') }}</span>
          <div role="radiogroup" :aria-labelledby="`${titleId}-format`" class="inline-flex w-max overflow-hidden rounded-ctl border border-line-control">
            <button v-for="f in FORMATS" :key="f" type="button" role="radio" :aria-checked="format === f" :data-test="`audience-export-format-${f}`" class="h-8 px-3.5 text-[13px] touch:h-11" :class="format === f ? 'bg-ink-900 font-semibold text-surface' : 'bg-surface text-ink-700'" @click="format = f">
              {{ f === 'xlsx' ? 'Excel (.xlsx)' : 'CSV' }}
            </button>
          </div>
        </div>

        <fieldset class="flex flex-col gap-2">
          <legend class="mb-2 text-[13px] font-semibold text-ink-900">{{ t('Columns', 'Columnas') }}</legend>
          <div class="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
            <label v-for="c in COLUMNS" :key="c.key" class="flex items-center gap-2 text-[13px] text-ink-700 touch:min-h-11">
              <input type="checkbox" class="h-4 w-4 accent-brand" :checked="chosen.has(c.key)" :data-test="`audience-export-col-${c.key}`" @change="toggle(c.key)" />
              {{ say(c.label) }}
            </label>
          </div>
        </fieldset>

        <div class="flex gap-2.5 rounded-ctl border border-line bg-surface-subtle px-3.5 py-3">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="mt-0.5 shrink-0 text-ink-500" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
          <p class="text-[12.5px] leading-snug text-ink-500">
            {{ t('The file holds patients\' personal details. The download is recorded in the activity log (who, when and how many). Only people with the "Data" permission can export.', 'El archivo lleva datos personales de pacientes. La descarga queda en el registro de actividad (quién, cuándo y cuántos). Solo pueden exportar quienes tienen el permiso «Datos».') }}
          </p>
        </div>
        <p v-if="!allowed" class="text-[12.5px] text-warning-text" data-test="audience-export-denied">{{ t('Your role does not include the "Data" permission, so you cannot export. Ask an owner.', 'Tu rol no incluye el permiso «Datos», así que no puedes exportar. Pídeselo a un propietario.') }}</p>
        <p v-if="failed" class="text-[12.5px] text-danger-text">{{ t('The export failed. Try again in a moment.', 'La exportación ha fallado. Vuelve a intentarlo en un momento.') }}</p>
      </div>

      <div class="flex justify-end gap-2 border-t border-line px-5 py-3.5">
        <UiBtn @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn variant="primary" data-test="audience-export-download" :disabled="!allowed || busy || !chosen.size || exportsBlocked" @click="download">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M4 21h16" /></svg>
          {{ busy ? t('Exporting…', 'Exportando…') : howMany === null ? t('Download', 'Descargar') : t(`Download ${howMany} patients`, `Descargar ${howMany} pacientes`) }}
        </UiBtn>
      </div>
    </div>
  </div>
</template>
