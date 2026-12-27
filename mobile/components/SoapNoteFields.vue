<script setup lang="ts">
// The visit note in four labelled sections -- Subjective, Objective, Action,
// Plan -- as the web's charting writes it (components/patients/
// ExamAutofill.vue): one visit_notes body, "Subjective: …\n\nObjective: …",
// so a note charted here reads as sections on the web and back
// (utils/visitNote parses both). The labels are stored in English, as the
// web stores them, and shown in the reader's language.
//
// Drawn as a document (Mi día redesign, canvas A2): a label, the text with no
// box around it, a hairline under each field, and under each in grey what
// that field said at the patient's last visit (`previous`) -- reference only,
// nothing is copied from it. Action and Plan take what the visit screen puts
// under them (the listing chips, the exercises) through slots.
//
// Under Objective, quick findings: a spine level and side, then a finding;
// each tap adds a line, which can be edited before it is saved.
import { parseVisitNote } from '../../utils/visitNote'
import { splitListingLine, syncListingLine } from '../../utils/spinalListings'
import { syncRomLine, type RomRegion } from '../../utils/rangeOfMotion'
import { growTextarea } from '../../utils/growTextarea'

type Key = 'Subjective' | 'Objective' | 'Action' | 'Plan'
const props = defineProps<{ modelValue: string; disabled?: boolean; previous?: { day: string; sections: Partial<Record<Key, string>> } | null }>()
const emit = defineEmits<{ 'update:modelValue': [value: string]; input: []; blur: [] }>()
const t = useT()

const KEYS: Key[] = ['Subjective', 'Objective', 'Action', 'Plan']
const fields = reactive<Record<Key, string>>({ Subjective: '', Objective: '', Action: '', Plan: '' })
const LABELS = computed<Record<Key, string>>(() => ({
  Subjective: t('Subjective', 'Subjetivo'),
  Objective: t('Objective', 'Objetivo'),
  Action: t('Action', 'Acción'),
  Plan: t('Plan', 'Plan'),
}))
// The web's own placeholders (ExamAutofill), so both say the same.
const HINTS = computed<Record<Key, string>>(() => ({
  Subjective: t('How they come in today, what has changed since last time…', 'Cómo viene hoy, qué ha cambiado desde la última vez…'),
  Objective: t('What you find on examination: tests, palpation, mobility…', 'Lo que encuentras al explorar: pruebas, palpación, movilidad…'),
  Action: t('What you do today…', 'Lo que haces hoy…'),
  Plan: t('Recommendations until next time: posture, activity, when they come back…', 'Recomendaciones hasta la próxima: postura, actividad, cuándo vuelve…'),
}))

// The body as the web writes it. What was last emitted is remembered so an
// echo of our own value is not parsed back over what is being typed.
let lastEmitted: string | null = null
function compose() {
  return KEYS.map((k) => `${k}: ${fields[k].trim()}`).join('\n\n')
}
function fill(body: string) {
  const parsed = parseVisitNote(body)
  for (const k of KEYS) fields[k] = ''
  if (parsed.structured) {
    for (const s of parsed.sections) if (KEYS.includes(s.label as Key)) fields[s.label as Key] = s.text
    if (parsed.preamble) fields.Subjective = [parsed.preamble, fields.Subjective].filter(Boolean).join('\n\n')
  } else {
    // Free text written before switching: kept, as what the patient said --
    // except the listing's "Ajustado: …" line, which goes back to Action.
    const { line, rest } = splitListingLine(body.trim())
    fields.Subjective = rest
    fields.Action = line
  }
  void nextTick(sizeAll)
}
watch(
  () => props.modelValue,
  (v) => {
    if (v === lastEmitted) return
    fill(v)
  },
  { immediate: true },
)
function changed() {
  const body = KEYS.every((k) => !fields[k].trim()) ? '' : compose()
  lastEmitted = body
  emit('update:modelValue', body)
  emit('input')
}

// Each field grows with what is written in it, as a page does.
const boxes = ref<Record<string, HTMLTextAreaElement | null>>({})
// Without losing the screen's place: see utils/growTextarea.
const size = (el: HTMLTextAreaElement | null | undefined) => growTextarea(el)
function sizeAll() {
  for (const k of KEYS) size(boxes.value[k])
}
onMounted(sizeAll)
function onInput(k: Key) {
  size(boxes.value[k])
  changed()
}

// The listing's "Ajustado: …" line, kept as Action's first line (the listing
// chips emit it), and a section brought over from elsewhere.
function setListingLine(line: string) {
  const next = syncListingLine(fields.Action, line)
  if (next === fields.Action) return
  fields.Action = next
  void nextTick(() => size(boxes.value.Action))
  changed()
}
// The range of motion's "Movilidad CX: …" line for one zone, kept in Objective.
function setRomLine(region: RomRegion, line: string) {
  const next = syncRomLine(fields.Objective, region, line, [t('Range of motion', 'Movilidad')])
  if (next === fields.Objective) return
  fields.Objective = next
  void nextTick(() => size(boxes.value.Objective))
  changed()
}
function bringSection(section: Key | 'Note', text: string) {
  const k: Key = section === 'Note' ? 'Subjective' : section
  fields[k] = fields[k].trim() ? `${fields[k].replace(/\s+$/, '')}\n${text}` : text
  void nextTick(() => size(boxes.value[k]))
  changed()
}
defineExpose({ setListingLine, setRomLine, bringSection })

// -- Quick findings ---------------------------------------------------------------
const LEVELS = ['OCC', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12', 'L1', 'L2', 'L3', 'L4', 'L5', 'S1', 'SI']
const clinicType = useClinicType()
const listingsOn = computed(() => clinicType.on('listings'))
const level = ref('')
const side = ref<'L' | 'R' | ''>('')
const FINDINGS = computed(() => [
  t('Tenderness to palpation', 'Dolor a la palpación'),
  t('Muscle spasm', 'Espasmo muscular'),
  t('Restricted ROM', 'Movilidad restringida'),
  t('Trigger point', 'Punto gatillo'),
  t('Positive orthopedic test', 'Test ortopédico positivo'),
  t('Postural asymmetry', 'Asimetría postural'),
  t('Antalgic gait', 'Marcha antiálgica'),
  t('Decreased strength', 'Fuerza disminuida'),
  'P', 'PR', 'PL', 'PRI', 'PLI', 'PRS', 'PLS',
])
const findingsOpen = ref(false)
function addFinding(f: string) {
  const line = [level.value ? `${level.value}${side.value}` : null, f].filter(Boolean).join(' ')
  fields.Objective = fields.Objective.trim() ? `${fields.Objective.replace(/\s+$/, '')}\n${line}` : line
  void nextTick(() => size(boxes.value.Objective))
  changed()
}
function undoFinding() {
  const lines = fields.Objective.split('\n')
  lines.pop()
  fields.Objective = lines.join('\n')
  void nextTick(() => size(boxes.value.Objective))
  changed()
}
const linkClass = 'self-start text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px]'
</script>

<template>
  <div class="flex flex-col" data-cy="soap-fields">
    <div v-for="k in KEYS" :key="k" :data-phrase-section="k" class="flex flex-col gap-1.5 border-b border-line py-3.5">
      <div class="flex items-baseline gap-2">
        <span :id="`soap-label-${k}`" class="text-[13px] font-medium text-ink-700">{{ LABELS[k] }}</span>
        <slot :name="`head-${k}`" />
      </div>
      <textarea
        :ref="(el) => (boxes[k] = el as HTMLTextAreaElement | null)"
        v-model="fields[k]"
        :aria-labelledby="`soap-label-${k}`"
        rows="1"
        :placeholder="HINTS[k]"
        :readonly="disabled"
        class="block min-h-[26px] w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[16px] leading-[1.5] text-ink-900 placeholder:text-ink-faint focus:outline-none focus:ring-0"
        :data-cy="`soap-${k.toLowerCase()}`"
        @input="onInput(k)"
        @blur="emit('blur')"
      />
      <!-- What this field said last time: reference only. -->
      <p v-if="previous?.sections[k]" class="line-clamp-3 whitespace-pre-line text-[13px] leading-[1.45] text-ink-muted2" :data-cy="`soap-previous-${k.toLowerCase()}`">
        <span class="tabular-nums">{{ previous.day }}</span> · {{ previous.sections[k] }}
      </p>
      <template v-if="k === 'Objective' && !disabled">
        <button type="button" :class="linkClass" :aria-expanded="findingsOpen" data-cy="soap-findings-toggle" @click="findingsOpen = !findingsOpen">
          {{ findingsOpen ? t('Hide quick findings', 'Ocultar hallazgos rápidos') : t('+ Quick findings', '+ Hallazgos rápidos') }}
        </button>
        <div v-if="findingsOpen" class="flex flex-col gap-1.5 py-1" data-cy="soap-findings">
          <div class="flex items-center gap-1.5">
            <!-- The spine level and side are the listings module (Settings › Clinic type). -->
            <select v-if="listingsOn" v-model="level" class="h-11 rounded-[10px] border border-line-control bg-surface px-2 text-[14px] text-ink-900" :aria-label="t('Spine level', 'Nivel vertebral')" data-cy="soap-level">
              <option value="">{{ t('Level', 'Nivel') }}</option>
              <option v-for="l in LEVELS" :key="l" :value="l">{{ l }}</option>
            </select>
            <!-- L / R as written into the note, the codes the web charts with -->
            <button v-for="s in (listingsOn ? (['L', 'R'] as const) : [])" :key="s" type="button" class="h-11 w-11 rounded-[10px] text-[14px]" :class="side === s ? 'bg-brand-tint text-brand-text ring-1 ring-inset ring-brand-tintBorder' : 'bg-surface-subtle text-ink-700'" :aria-pressed="side === s" :aria-label="s === 'L' ? t('Left', 'Izquierda') : t('Right', 'Derecha')" @click="side = side === s ? '' : s">
              {{ s }}
            </button>
            <button type="button" class="ml-auto h-11 px-2 text-[13px] text-ink-muted disabled:opacity-40" :disabled="!fields.Objective.trim()" @click="undoFinding">{{ t('Undo line', 'Deshacer línea') }}</button>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button v-for="f in FINDINGS" :key="f" type="button" class="min-h-9 rounded-[8px] bg-surface-subtle px-2.5 text-[13px] text-ink-700 active:bg-brand-tint" data-cy="soap-finding" @click="addFinding(f)">{{ f }}</button>
          </div>
        </div>
      </template>
      <slot :name="`after-${k}`" />
    </div>
  </div>
</template>
