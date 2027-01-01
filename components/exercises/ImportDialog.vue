<script setup lang="ts">
import Papa from 'papaparse'
import { exerciseImportDelimiter, exerciseImportTemplateCsv, planExerciseImport, type ExerciseImportPlan, type ExerciseImportProblem, type ExerciseImportRow } from '~/utils/exerciseImport'

// "Import CSV" on the exercise library (components/exercises/Library.vue):
// many exercises at once from a spreadsheet, usually one YouTube link each.
//
// Two steps in one dialog: pick a file (or download the template), then look
// at what will be created -- every row that cannot be, and why, is shown and
// left out. Nothing is written before the second step's button, which closes
// the dialog and says how many went in.
//
// The rows are inserted exactly as the "New exercise" form inserts one, from
// the browser under the person's own session, so the library's RLS, the
// two-factor and read-only guards and the media_url check all apply as they
// would to a typed one.
const props = defineProps<{ accountId: string; teamMemberId: string | null; existingNames: string[] }>()
const emit = defineEmits<{ close: []; imported: [count: number] }>()
const t = useT()
const supabase = useSupabaseClient()
const { showToast } = useToast()

const stage = ref<'pick' | 'preview'>('pick')
const fileName = ref('')
const fileError = ref('')
const dragOver = ref(false)
const plan = ref<ExerciseImportPlan | null>(null)
// Rows the person unticked in the preview: valid, but not wanted this time.
const leftOut = ref(new Set<number>())
const saving = ref(false)
const saveError = ref('')

const rows = computed(() => plan.value?.rows ?? [])
const valid = computed(() => rows.value.filter((r) => !r.problem))
const chosen = computed(() => valid.value.filter((r) => !leftOut.value.has(r.line)))
const flagged = computed(() => rows.value.filter((r) => r.problem))

function problemLabel(p: ExerciseImportProblem) {
  switch (p) {
    case 'missing_name':
      return t('No name', 'Sin nombre')
    case 'bad_video':
      return t('The video is not on YouTube or Vimeo', 'El vídeo no es de YouTube ni Vimeo')
    case 'exists':
      return t('Already in the library', 'Ya está en la biblioteca')
    case 'repeated':
      return t('Repeated in the file', 'Repetido en el archivo')
  }
}

function downloadTemplate() {
  // The BOM makes Excel read the file as UTF-8, so accents typed into it
  // survive the round trip.
  const blob = new Blob(['\uFEFF' + exerciseImportTemplateCsv()], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'plantilla-ejercicios.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function readCells(file: File): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name)) {
    // Loaded only when someone picks a spreadsheet, not with the page.
    const { readSheet } = await import('read-excel-file/browser')
    const sheet = (await readSheet(file)) as unknown[][]
    return sheet.map((line) => line.map((v) => (v === null || v === undefined ? '' : String(v).trim())))
  }
  // file.text() decodes UTF-8 and drops a BOM; the replace is for the odd
  // file that carries two.
  const text = (await file.text()).replace(/^\uFEFF/, '')
  const parsed = Papa.parse<string[]>(text, { delimiter: exerciseImportDelimiter(text), skipEmptyLines: 'greedy' })
  const broken = parsed.errors.find((e) => e.type === 'Quotes')
  if (broken) throw new Error(t(`Unclosed quotes near line ${(broken.row ?? 0) + 1}.`, `Comillas sin cerrar cerca de la línea ${(broken.row ?? 0) + 1}.`))
  return parsed.data
}

async function handleFile(file: File) {
  fileError.value = ''
  fileName.value = file.name
  if (/\.xls$/i.test(file.name)) {
    fileError.value = t('Old .xls files cannot be read. Save it as .xlsx or CSV and try again.', 'Los archivos .xls antiguos no se pueden leer. Guárdalo como .xlsx o CSV y vuelve a intentarlo.')
    return
  }
  let cells: string[][]
  try {
    cells = await readCells(file)
  } catch (err) {
    fileError.value = t(`Could not read this file: ${(err as Error).message}`, `No se pudo leer este archivo: ${(err as Error).message}`)
    return
  }
  const next = planExerciseImport(cells, props.existingNames)
  if (next.noNameColumn) {
    fileError.value = t('No column is called "nombre". Use the template, or name the columns nombre, video_youtube and instrucciones.', 'Ninguna columna se llama «nombre». Usa la plantilla o nombra las columnas nombre, video_youtube e instrucciones.')
    return
  }
  if (next.rows.length === 0) {
    fileError.value = t('This file has no exercises, only the header row.', 'Este archivo no tiene ejercicios, solo la fila de títulos.')
    return
  }
  plan.value = next
  leftOut.value = new Set()
  stage.value = 'preview'
}
function onDrop(e: DragEvent) {
  dragOver.value = false
  const file = e.dataTransfer?.files?.[0]
  if (file) handleFile(file)
}
function onFileInput(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) handleFile(file)
  // The same file again, after fixing it in Excel, still counts as a change.
  input.value = ''
}

function toggle(r: ExerciseImportRow) {
  const next = new Set(leftOut.value)
  if (next.has(r.line)) next.delete(r.line)
  else next.add(r.line)
  leftOut.value = next
}

/** Where the video is, in a word. */
function videoLabel(r: ExerciseImportRow) {
  if (r.mediaUrl) return /vimeo/i.test(r.mediaUrl) ? 'Vimeo' : 'YouTube'
  return r.video ? '—' : t('No video', 'Sin vídeo')
}

function startOver() {
  stage.value = 'pick'
  plan.value = null
  fileName.value = ''
  saveError.value = ''
}

// In batches, so a library of several hundred is not one request PostgREST
// has to take whole; a batch that fails stops the import and says how many
// went in before it.
const BATCH = 100
async function importRows() {
  if (saving.value || chosen.value.length === 0) return
  saving.value = true
  saveError.value = ''
  const todo = chosen.value
  let created = 0
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH).map((r) => ({
      account_id: props.accountId,
      created_by: props.teamMemberId,
      name: r.name,
      instructions: r.instructions || null,
      media_url: r.mediaUrl,
    }))
    const { error } = await supabase.from('exercises').insert(batch as never)
    if (error) {
      saveError.value = error.message
      break
    }
    created += batch.length
  }
  saving.value = false
  if (created > 0) emit('imported', created)
  if (saveError.value) {
    // What went in is in the library now, so it is not offered again.
    if (created > 0) {
      const line = todo[created - 1]!.line
      plan.value = { ...plan.value!, rows: rows.value.filter((r) => r.line > line || r.problem) }
      saveError.value = t(`${created} were imported and then it stopped: ${saveError.value}`, `Se importaron ${created} y luego se detuvo: ${saveError.value}`)
    }
    return
  }
  const skipped = rows.value.length - created
  const done = created === 1 ? t('1 exercise imported', '1 ejercicio importado') : t(`${created} exercises imported`, `${created} ejercicios importados`)
  showToast(skipped ? `${done} · ${skipped === 1 ? t('1 skipped', '1 omitido') : t(`${skipped} skipped`, `${skipped} omitidos`)}` : done)
  emit('close')
}
</script>

<template>
  <UiModal size="lg" :title="t('Import exercises', 'Importar ejercicios')" :busy="saving" :keep-on-backdrop="stage === 'preview'" cy="exercise-import" @close="emit('close')">
    <!-- 1. The file -->
    <div v-if="stage === 'pick'" class="flex flex-col gap-3">
      <label
        class="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-card border border-dashed px-6 py-12 text-center focus-within:shadow-focus"
        :class="dragOver ? 'border-ink-900 bg-surface-subtle' : 'border-line-control hover:bg-surface-subtle'"
        @dragover.prevent="dragOver = true"
        @dragleave.prevent="dragOver = false"
        @drop.prevent="onDrop"
      >
        <span class="text-[14px] text-ink-900">{{ t('Choose a CSV or Excel file', 'Elige un archivo CSV o Excel') }}</span>
        <span class="text-[13px] text-ink-muted">{{ t('or drop it here', 'o suéltalo aquí') }}</span>
        <input type="file" accept=".csv,.txt,.xlsx,text/csv" class="sr-only" data-cy="exercise-import-file" @change="onFileInput" />
      </label>
      <p v-if="fileError" role="alert" class="text-[13px] text-danger-text" data-cy="exercise-import-file-error">{{ fileError }}</p>
      <p class="flex items-center gap-1.5 text-[13px]">
        <UiBtn variant="link" tone="ink" inline data-cy="exercise-import-template" @click="downloadTemplate">{{ t('Download template', 'Descargar plantilla') }}</UiBtn>
        <UiInfoTip
          :text="
            t(
              'One exercise per row, with the columns nombre (required), video_youtube (YouTube or Vimeo) and instrucciones. Sets and repetitions are chosen when assigning.',
              'Un ejercicio por fila, con las columnas nombre (obligatoria), video_youtube (YouTube o Vimeo) e instrucciones. Las series y repeticiones se eligen al asignar.',
            )
          "
        />
      </p>
    </div>

    <!-- 2. What will be created -->
    <template v-else>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line pb-3 text-[13px]">
        <span class="min-w-0 flex-1 truncate text-ink-900">{{ fileName }}</span>
        <UiBtn variant="link" tone="ink" inline :disabled="saving" data-cy="exercise-import-restart" @click="startOver">{{ t('Choose another', 'Elegir otro') }}</UiBtn>
        <UiBtn variant="link" tone="ink" inline @click="downloadTemplate">{{ t('Download template', 'Descargar plantilla') }}</UiBtn>
      </div>
      <p class="pb-1 pt-3 text-[13px] text-ink-muted" data-cy="exercise-import-counts">
        <span data-cy="exercise-import-valid">{{ valid.length === 1 ? t('1 ready', '1 listo') : t(`${valid.length} ready`, `${valid.length} listos`) }}</span><span v-if="flagged.length" data-cy="exercise-import-flagged"> · {{ flagged.length === 1 ? t('1 will be skipped', '1 se omite') : t(`${flagged.length} will be skipped`, `${flagged.length} se omiten`) }}</span>
      </p>
      <ul>
        <li v-for="r in rows" :key="r.line" class="border-b border-line-row" data-cy="exercise-import-row" :data-problem="r.problem ?? undefined">
          <label class="grid min-h-11 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 py-1.5 text-[13px] sm:grid-cols-[16px_minmax(0,1fr)_130px_170px]" :class="r.problem ? 'text-ink-muted' : 'text-ink-900'">
            <input type="checkbox" class="h-[15px] w-[15px] accent-ink-900" :disabled="!!r.problem" :checked="!r.problem && !leftOut.has(r.line)" :aria-label="t(`Import ${r.name}`, `Importar ${r.name}`)" data-cy="exercise-import-row-check" @change="toggle(r)" />
            <span class="truncate" :data-tip="r.instructions || undefined">{{ r.name || t(`Row ${r.line}, no name`, `Fila ${r.line}, sin nombre`) }}</span>
            <a v-if="r.mediaUrl" :href="r.mediaUrl" target="_blank" rel="noopener" class="text-ink-muted hover:underline" data-cy="exercise-import-row-video">{{ videoLabel(r) }}</a>
            <span v-else class="text-ink-muted">{{ videoLabel(r) }}</span>
            <span v-if="r.problem" class="col-span-2 col-start-2 sm:col-span-1 sm:col-start-auto" data-cy="exercise-import-row-problem">{{ problemLabel(r.problem) }}</span>
          </label>
        </li>
      </ul>
      <p v-if="saveError" role="alert" class="pt-3 text-[13px] text-danger-text" data-cy="exercise-import-error">{{ saveError }}</p>
    </template>
    <template v-if="stage === 'preview'" #footer>
      <UiBtn variant="ghost" :disabled="saving" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :loading="saving" :disabled="chosen.length === 0" data-cy="exercise-import-confirm" @click="importRows">{{ t(`Import ${chosen.length}`, `Importar ${chosen.length}`) }}</UiBtn>
    </template>
  </UiModal>
</template>
