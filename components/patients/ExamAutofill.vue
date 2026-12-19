<script setup lang="ts">
import { parseVisitNote } from '~/utils/visitNote'
import { syncListingLine } from '~/utils/spinalListings'
import { syncRomLine, type RomRegion } from '~/utils/rangeOfMotion'
import { growTextarea } from '~/utils/growTextarea'
import { soapNoteFromPrevious, soapNoteIsBlank, type SoapValues } from '~/utils/soapNoteCopy'
// First version of the chiropractic exam-finding grid, replicating the
// reference tool: pick a spine segment + side, an optional directional
// modifier, then a finding code -- each click appends one line to
// Objective. Saved as a single visit_notes row (SOAP-formatted body) tied
// to the current appointment, same table/shape the rest of the app already
// uses for visit notes (AppointmentsNotesPanel, VisitNotesTab).
//
// Redesign note: the My Day charting card only has room for a compact
// "Quick add" chip row (per the design spec) -- the full spine-segment +
// modifier + 60-code grid is real, valuable functionality that predates
// this redesign, so it's kept intact but tucked behind an "Advanced
// findings picker" disclosure instead of always taking up the whole card.
// Mi Día (6 Dec 2026 redesign, canvas V3-C1) draws it as a document: each
// section a label, borderless text and a hairline, and under it in grey what
// that section said last time (`previous`). While nothing has been typed,
// "Copiar última nota" (`copyLastNote`, offered by the page while
// `canCopyLast`) fills every section with those same lines -- it was dropped
// in that redesign and missed within days. The listing sits inside Action
// and the exercises under Plan, through the `after-Action` / `after-Plan` slots; the findings picker
// is folded behind "Hallazgos" under Objective. Where the note stands
// (saving, saved, failed) is exposed for the page to show, not drawn here.
type Section = 'Subjective' | 'Objective' | 'Action' | 'Plan'
const props = defineProps<{ appointmentId: string; patientId: string; previous?: { day: string; sections: Partial<Record<Section, string>> } | null }>()
const emit = defineEmits<{ saved: [] }>()

const supabase = useSupabaseClient()
const t = useT()

interface Segment { level: string; band: 'cervical' | 'thoracic' | 'lumbar' }
const SEGMENTS: Segment[] = [
  { level: 'OCC', band: 'cervical' },
  ...['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'].map((level) => ({ level, band: 'cervical' as const })),
  ...['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12'].map((level) => ({ level, band: 'thoracic' as const })),
  ...['L1', 'L2', 'L3', 'L4', 'L5'].map((level) => ({ level, band: 'lumbar' as const })),
]
const BAND_CLASS: Record<Segment['band'], string> = {
  cervical: 'bg-surface-subtle',
  thoracic: 'bg-surface-subtle2',
  lumbar: 'bg-surface-subtle',
}

const MODIFIERS = ['Left', 'Right', 'Pos', 'Ant', 'Sup', 'Inf'] as const
type Modifier = (typeof MODIFIERS)[number]

const CODE_GRID: string[][] = [
  ['P', 'PR', 'PL', 'PRI', 'PLI', 'PRS'],
  ['PLS', '+', '-', 'R', 'L', 'None'],
  ['CAT III', 'CAT II INSTABLE', 'CAT II STABLE', 'CAT I', 'CX MAJOR', 'PELVIS MAJOR'],
  ['TMJ PS', 'TMJ AI', 'CALF TENDERNESS', 'PLUMB LINE', 'AP', 'LAT'],
  ['HAND DOM', 'LEG DOM', 'EYE DOM', 'EAR DOM', 'ROM CX', 'ROM TX'],
  ['ROM LX', 'PI', 'AS', 'EX', 'IN', 'EXTENSION'],
  ['FLEXION', 'ROTATION', 'LAT FLEXION', '^', 'v', 'MORO REFLEX'],
  ['GALANT REFLEX', 'SUCKING REFLEX', 'BABINSKY', 'ATNR', 'STNR', 'TLR'],
  ['FEAR PARALYSIS', 'PALMAR GRASP', 'PEREZ REFLEX', 'ASR', 'AIR', 'ASL'],
  ['AIL', 'ASRP', 'ASRA', 'ASLP', 'ASLA', 'HYPERTROPIA'],
]

// A small, generic set of common chiropractic exam findings for one-click
// charting -- UI convenience text, not a clinical/coded reference list.
const QUICK_ADD_FINDINGS = [
  'Tenderness to palpation',
  'Muscle spasm',
  'Restricted ROM',
  'Positive orthopedic test',
  'Trigger point',
  'Antalgic gait',
  'Postural asymmetry',
  'Decreased strength',
]

const advancedOpen = ref(false)
const selectedSegment = ref<{ level: string; side: 'L' | 'R' } | null>(null)
const selectedModifier = ref<Modifier | null>(null)

function pickSegment(level: string, side: 'L' | 'R') {
  selectedSegment.value = selectedSegment.value?.level === level && selectedSegment.value?.side === side ? null : { level, side }
}
function toggleModifier(m: Modifier) {
  selectedModifier.value = selectedModifier.value === m ? null : m
}

const subjective = ref('')
const objective = ref('')
const action = ref('')
const plan = ref('')
const findings = ref<string[]>([])
const noteId = ref<string | null>(null)

function pickCode(code: string) {
  const parts = [selectedSegment.value ? `${selectedSegment.value.level}${selectedSegment.value.side}` : null, selectedModifier.value, code].filter(Boolean)
  const line = parts.join(' ')
  findings.value = [...findings.value, line]
  objective.value = objective.value ? `${objective.value}\n${line}` : line
  // Saved like typing is, a moment later rather than on the click: the chip's
  // text is usually edited straight away, and that edit is saved with it.
  touch()
}

function insertDatestamp() {
  const stamp = new Date().toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  objective.value = objective.value ? `${objective.value}\n${stamp}` : stamp
  touch()
}
function newLine() {
  objective.value += '\n'
  touch()
}
function undoLast() {
  if (findings.value.length === 0) return
  findings.value = findings.value.slice(0, -1)
  const lines = objective.value.split('\n')
  lines.pop()
  objective.value = lines.join('\n')
  touch()
}
function clearAll() {
  findings.value = []
  objective.value = ''
  touch()
}

function compileBody() {
  return [`Subjective: ${subjective.value}`, `Objective: ${objective.value}`, `Action: ${action.value}`, `Plan: ${plan.value}`].join('\n\n')
}
// The convention itself lives in utils/visitNote, so the pane that writes a
// note and every screen that reads one share a single definition of what a
// note is made of.
function parseBody(body: string) {
  const sections: Record<string, string> = {}
  for (const section of parseVisitNote(body).sections) sections[section.label] = section.text
  return sections
}

// Saved as it is typed (useVisitNoteAutosave): a moment after the last
// change, when the tab is hidden, and when the pane goes. These boxes used to
// be written only by "Save note", "Sign" or switching patient, so a note
// typed and then left in an open tab was lost with the tab.
//
// One row per visit: the first save inserts it, every later one updates it,
// one at a time. (Saves used to overlap: tabbing between boxes fired a second
// save while the first insert was in flight, noteId was still null, and it
// inserted a SECOND note -- five appointments in production ended up with
// duplicates, one with eight rows. The engine's queue is what prevents that.)
//
// 'saved' fires only when the note is first created: that is what flips the
// worklist's "Charted" stage, and later saves need no list reload.
//
// The visit being written: fixed per mount (My Day keys this pane by
// appointment), and moved only by the reset below.
let writingFor = props.appointmentId
const autosave = useVisitNoteAutosave({
  appointmentId: () => writingFor,
  noteId,
  body: compileBody,
  onSaved: (_row, created) => {
    if (created) emit('saved')
  },
})
const { state: saveState, errorKind: saveErrorKind, savedAt } = autosave

// Typed before the note on this visit had loaded: saving then would insert a
// second note beside it, so the change waits for the load.
let touchedWhileLoading = false
function touch() {
  if (loadingNote.value) touchedWhileLoading = true
  else autosave.changed()
}

/**
 * Writes the note now, typed in or not: "Sign" commits what is on screen.
 * Resolves false when the write failed -- the engine never rejects, it marks
 * itself 'error' and retries -- so a caller about to close this pane can
 * leave it open, with the failure on screen, instead of hiding it.
 */
async function save(): Promise<boolean> {
  await autosave.saveNowForced()
  return autosave.state.value !== 'error'
}

// Prefills the SOAP fields with the patient's previous note, so a returning
// patient's chart can be copied forward and edited rather than typed from
// scratch. With `previous` given it is exactly the grey lines on screen (the
// last visit BEFORE this one); without, the most recent note on another visit.
const current = (): SoapValues => ({ Subjective: subjective.value, Objective: objective.value, Action: action.value, Plan: plan.value })
async function copyLastNote() {
  let sections: Partial<Record<Section, string>> | null = props.previous?.sections ?? null
  if (!sections) {
    const { data } = await supabase
      .from('visit_notes')
      .select('body, appointment_id, appointments!inner(patient_id)')
      .eq('appointments.patient_id', props.patientId)
      .neq('appointment_id', props.appointmentId)
      .order('created_at', { ascending: false })
      .limit(1)
    const last = data?.[0] as { body: string } | undefined
    if (!last) return
    sections = parseBody(last.body)
  }
  const next = soapNoteFromPrevious(current(), sections)
  subjective.value = next.Subjective
  objective.value = next.Objective
  action.value = next.Action
  plan.value = next.Plan
  touch()
}
/** Offered while nothing is typed and the previous visit's note has text to copy. */
const canCopyLast = computed(() => !loadingNote.value && !!props.previous && Object.values(props.previous.sections).some((s) => s?.trim()) && soapNoteIsBlank(current()))

// Defense-in-depth alongside practitioner.vue's :key on the charting pane
// (which is what actually protects My Day today, by destroying and
// recreating this component per appointment switch): if this component is
// ever reused for a different appointment without being remounted, noteId
// must not carry over -- a stale noteId here is exactly what turned a save
// for one patient into an UPDATE against a different patient's note. See
// the account of that incident above doSave().
watch(
  () => props.appointmentId,
  () => {
    writingFor = props.appointmentId
    noteId.value = null
    autosave.reset()
    touchedWhileLoading = false
    subjective.value = ''
    objective.value = ''
    action.value = ''
    plan.value = ''
    findings.value = []
    selectedSegment.value = null
    selectedModifier.value = null
  },
)

// The visit's note as it stands, when there is one. Without this, reopening a
// visit charted earlier showed four empty boxes, and typing into them saved a
// SECOND note on the visit rather than editing the first.
const loadingNote = ref(true)
async function loadExisting() {
  loadingNote.value = true
  const id = props.appointmentId
  const { data } = await supabase.from('visit_notes').select('id, body').eq('appointment_id', id).order('created_at', { ascending: false }).limit(1)
  if (id !== props.appointmentId) return
  const row = (data as { id: string; body: string }[] | null)?.[0]
  if (row && !touchedWhileLoading && !autosave.unsaved()) {
    noteId.value = row.id
    const parsed = parseVisitNote(row.body)
    if (parsed.structured) {
      const sections = parseBody(row.body)
      subjective.value = [parsed.preamble, sections.Subjective ?? ''].filter(Boolean).join('\n\n')
      objective.value = sections.Objective ?? ''
      action.value = sections.Action ?? ''
      plan.value = sections.Plan ?? ''
    } else {
      // A free-text note (written elsewhere) is kept, as what was said.
      subjective.value = row.body.trim()
    }
  }
  loadingNote.value = false
  if (touchedWhileLoading) {
    touchedWhileLoading = false
    autosave.changed()
  }
}
onMounted(loadExisting)
watch(() => props.appointmentId, loadExisting)

// Changes made from outside the boxes -- the listing beside the note, "Bring
// over" from the last visit -- are saved the same way as typing.
function saveSoon() {
  touch()
}

/** The listing's "Ajustado: …" line, kept as Action's first line. */
function setListingLine(line: string) {
  const next = syncListingLine(action.value, line)
  if (next === action.value) return
  action.value = next
  saveSoon()
}
/** The range of motion's "Movilidad CX: …" line for one zone, kept in Objective (RomVisitButton emits it). */
function setRomLine(region: RomRegion, line: string) {
  const next = syncRomLine(objective.value, region, line, [t('Range of motion', 'Movilidad')])
  if (next === objective.value) return
  objective.value = next
  saveSoon()
}
/** A section from the previous visit, added to today's (or the whole note into Subjective). */
function bringSection(section: 'Subjective' | 'Objective' | 'Action' | 'Plan' | 'Note', text: string) {
  const target = section === 'Note' ? subjective : section === 'Subjective' ? subjective : section === 'Objective' ? objective : section === 'Action' ? action : plan
  target.value = target.value.trim() ? `${target.value}\n${text}` : text
  saveSoon()
}

/** "Reintentar" on a failed save. */
function retry() {
  void autosave.save()
}

defineExpose({ save, copyLastNote, canCopyLast, setListingLine, setRomLine, bringSection, saveState, saveErrorKind, savedAt, retry })

const values = { Subjective: subjective, Objective: objective, Action: action, Plan: plan } as const
const FIELDS = computed<{ key: Section; label: string; placeholder: string }[]>(() => [
  { key: 'Subjective', label: t('Subjective', 'Subjetivo'), placeholder: t('How they come in today, what has changed since last time…', 'Cómo viene hoy, qué ha cambiado desde la última vez…') },
  { key: 'Objective', label: t('Objective', 'Objetivo'), placeholder: t('What you find on examination: tests, palpation, mobility…', 'Lo que encuentras al explorar: pruebas, palpación, movilidad…') },
  { key: 'Action', label: t('Action', 'Acción'), placeholder: t('What you do today…', 'Lo que haces hoy…') },
  { key: 'Plan', label: t('Plan', 'Plan'), placeholder: t('Recommendations until next time: posture, activity, when they come back…', 'Recomendaciones hasta la próxima: postura, actividad, cuándo vuelve…') },
])
const CY: Record<Section, string> = { Subjective: 'soap-subjective', Objective: 'soap-objective', Action: 'soap-action', Plan: 'soap-plan' }

// Each box grows with what is written in it, as a page would, rather than
// scrolling inside a fixed height.
const boxes = ref<Record<string, HTMLTextAreaElement | null>>({})
// growTextarea keeps the page where it was: re-measuring used to throw the
// note back to the top on every listing chip tapped.
const fit = (el: HTMLTextAreaElement | null | undefined) => growTextarea(el)
function fitAll() {
  nextTick(() => Object.values(boxes.value).forEach(fit))
}
watch([subjective, objective, action, plan], fitAll)
onMounted(fitAll)
function onBoxInput(e: Event) {
  fit(e.target as HTMLTextAreaElement)
  touch()
}

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <div data-cy="soap-note">
    <div v-for="f in FIELDS" :key="f.key" class="flex flex-col gap-2 border-b border-line py-4" :data-cy="`soap-field-${f.key}`" :data-phrase-section="f.key">
      <div class="flex items-baseline gap-3">
        <!-- The heading is bigger than the box's own text, and the hint under
             it lighter: at 12.5px the label read smaller than the placeholder
             it names, so the eye landed on the hint first. -->
        <label :for="`${fieldId}-${f.key}`" class="text-[16px] font-medium text-ink-900">{{ f.label }}</label>
        <slot :name="`head-${f.key}`" />
        <button
          v-if="f.key === 'Objective'"
          type="button"
          class="ml-auto text-[12.5px] text-ink-muted2 underline decoration-line-control underline-offset-[3px] hover:text-ink-900 hover:decoration-ink-900"
          :aria-expanded="advancedOpen"
          data-cy="soap-findings-toggle"
          @click="advancedOpen = !advancedOpen"
        >{{ advancedOpen ? t('Hide findings', 'Ocultar hallazgos') : t('+ Findings', '+ Hallazgos') }}</button>
      </div>
      <textarea
        :id="`${fieldId}-${f.key}`"
        :ref="(el) => (boxes[f.key] = el as HTMLTextAreaElement | null)"
        v-model="values[f.key].value"
        rows="1"
        :placeholder="f.placeholder"
        :data-cy="CY[f.key]"
        class="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[14.5px] leading-[1.6] text-ink-900 placeholder:font-normal placeholder:text-ink-faint3 focus:outline-none focus:ring-0"
        @input="onBoxInput"
      ></textarea>

      <!-- The findings picker, folded under Objective: what it adds lands there. -->
      <div v-if="f.key === 'Objective' && advancedOpen" class="mt-1 flex flex-col gap-3" data-cy="soap-findings">
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="chip in QUICK_ADD_FINDINGS"
            :key="chip"
            type="button"
            class="rounded-pill bg-surface-subtle px-2.5 py-1 text-[12px] text-ink-700 hover:bg-surface-subtle2"
            @click="pickCode(chip)"
          >
            {{ chip }}
          </button>
        </div>
        <div class="flex flex-col gap-4 lg:flex-row">
          <div class="w-full shrink-0 overflow-y-auto lg:w-40" style="max-height: 420px">
            <div v-for="seg in SEGMENTS" :key="seg.level" class="mb-0.5 flex items-center gap-1 rounded-ctlSm px-1 py-0.5 text-[11px]" :class="BAND_CLASS[seg.band]">
              <button
                type="button"
                class="w-5 rounded-[5px] text-center font-normal"
                :class="selectedSegment?.level === seg.level && selectedSegment?.side === 'L' ? 'bg-brand-tint text-brand-text' : 'text-ink-muted2 hover:bg-surface'"
                @click="pickSegment(seg.level, 'L')"
              >
                L
              </button>
              <span class="flex-1 text-center font-normal text-ink-600">{{ seg.level }}</span>
              <button
                type="button"
                class="w-5 rounded-[5px] text-center font-normal"
                :class="selectedSegment?.level === seg.level && selectedSegment?.side === 'R' ? 'bg-brand-tint text-brand-text' : 'text-ink-muted2 hover:bg-surface'"
                @click="pickSegment(seg.level, 'R')"
              >
                R
              </button>
            </div>
          </div>
          <div class="min-w-0 flex-1">
            <p class="text-[11.5px] text-ink-muted2">
              {{ t('Selected:', 'Seleccionado:') }} <span class="font-normal text-ink-700">{{ selectedSegment ? `${selectedSegment.level}${selectedSegment.side}` : t('None', 'Ninguno') }}</span>
              <span v-if="selectedModifier"> &middot; {{ selectedModifier }}</span>
            </p>
            <div class="mt-2 grid grid-cols-4 gap-1 text-[11px]">
              <button type="button" class="rounded-ctlSm py-1.5 font-normal text-ink-600 hover:bg-surface-subtle" @click="insertDatestamp">{{ t('Datestamp', 'Marca de fecha') }}</button>
              <button type="button" class="rounded-ctlSm py-1.5 font-normal text-ink-600 hover:bg-surface-subtle" @click="clearAll">{{ t('Clear all', 'Borrar todo') }}</button>
              <button type="button" class="rounded-ctlSm py-1.5 font-normal text-ink-600 hover:bg-surface-subtle" @click="newLine">{{ t('New line', 'Nueva línea') }}</button>
              <button type="button" class="rounded-ctlSm py-1.5 font-normal text-ink-600 hover:bg-surface-subtle" @click="undoLast">{{ t('Undo last', 'Deshacer último') }}</button>
            </div>
            <div class="mt-1 grid grid-cols-6 gap-1 text-[11px]">
              <button
                v-for="m in MODIFIERS"
                :key="m"
                type="button"
                class="rounded-ctlSm py-1.5 font-normal"
                :class="selectedModifier === m ? 'bg-brand-tint text-brand-text' : 'bg-surface-subtle text-ink-700 hover:bg-surface-subtle2'"
                @click="toggleModifier(m)"
              >
                {{ m }}
              </button>
            </div>
            <div class="mt-2 grid grid-cols-6 gap-1 text-[11px] leading-tight">
              <button
                v-for="code in CODE_GRID.flat()"
                :key="code"
                type="button"
                class="rounded-ctlSm bg-surface-subtle px-1 py-2 text-center font-normal text-ink-700 hover:bg-surface-subtle2"
                @click="pickCode(code)"
              >
                {{ code }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <slot :name="`after-${f.key}`" />
      <p v-if="previous?.sections[f.key]" class="flex items-baseline gap-2.5 text-[12.5px] leading-[1.5] text-ink-muted2" :data-cy="`soap-last-${f.key}`">
        <span class="shrink-0 tabular-nums">{{ previous.day }}</span>
        <span class="min-w-0 whitespace-pre-line break-words">{{ previous.sections[f.key] }}</span>
      </p>
    </div>
  </div>
</template>
