<script setup lang="ts">
import type { DocAnswerFormat, DocField, DocFieldType } from '../utils/docFields'
import { clearHiddenDocAnswers, docFieldVisibility, docShowIfControllers, dropDocShowIf, followDocOptionChange } from '../utils/docVisibility'
import { patientAttributeMergeToken } from '../utils/patientAttributes'

// `kind: 'note'` is a visit note template (Settings > Note templates) and the
// note written on one: the same blocks, but a field is set up by where its
// answer starts from (a question on a patient form, the last note) rather
// than by which patient column it fills, and an answer that arrived that way
// says so until it is changed.
const props = defineProps<{
  fields: DocField[]
  mode: 'build' | 'fill'
  kind?: 'form' | 'note'
  /** kind 'note', build mode: the patient-form questions a field can start from. */
  answerSources?: { key: string; label: string; form: string }[]
}>()
const isNote = computed(() => props.kind === 'note')
// A US clinic's tick box can record the patient's agreement to appointment
// texts (patients.sms_consent_at, set by the patient_docs trigger in
// 20261217205801_patient_sms_consent.sql when the form is completed). Not in
// LINKABLE_PATIENT_FIELDS: that list is text columns save_public_patient_doc
// writes, and this is a tick box nothing writes back into the form.
const offersSmsConsentLink = computed(() => useAccountStore().region === 'us')
const emit = defineEmits<{ 'update:fields': [DocField[]] }>()
const t = useT()

// FIELD_TYPES/DOC_MERGE_FIELDS (from ~/utils/docFields) carry their own
// English-only labels used to build stored template data (block type,
// merge-field key) -- these local maps translate the *display* of those
// same type/key values without touching the shared utils file or the
// underlying values that get stored/matched against.
const FIELD_TYPE_LABELS = computed<Record<DocFieldType, string>>(() => ({
  heading: t('Title', 'Título'),
  text: t('Text', 'Texto'),
  short_text: t('Short answer', 'Respuesta corta'),
  long_text: t('Long answer', 'Respuesta larga'),
  checkbox: t('Checkbox', 'Casilla'),
  choice: t('Options', 'Opciones'),
  scale: t('Scale from 0 to 10', 'Escala del 0 al 10'),
  rating: t('Rating (stars)', 'Valoración (estrellas)'),
  date: t('Date', 'Fecha'),
  signature: t('Signature', 'Firma'),
  drawable_image: t('Drawing on an image', 'Dibujo sobre una imagen'),
}))
/** The grey tile of each field's row and of its line in «Añadir campo». */
const TYPE_ICONS: Record<DocFieldType, string> = {
  heading: 'M6 4v16M18 4v16M6 12h12',
  text: 'M4 6h16M4 12h16M4 18h10',
  short_text: 'M4 9h16v6H4zM8 12h5',
  long_text: 'M4 5h16v14H4zM8 9h8M8 13h6',
  checkbox: 'M5 5h14v14H5zM9 12l2 2 4-4',
  choice: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14M12 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
  scale: 'M4 19h16M6 19v-4M10 19v-7M14 19v-10M18 19v-13',
  rating: 'M12 4l2.4 5 5.6.8-4 3.9 1 5.5-5-2.7-5 2.7 1-5.5-4-3.9 5.6-.8z',
  date: 'M5 6h14v14H5zM5 10h14M9 4v4M15 4v4',
  signature: 'M4 17c3-6 5-6 6-2s3 4 6-3M4 20h16',
  drawable_image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
}
const MERGE_FIELD_LABELS = computed<Record<string, string>>(() => ({
  first_name: t('First name', 'Nombre'),
  last_name: t('Last name', 'Apellidos'),
  date_of_birth: t('Date of birth', 'Fecha de nacimiento'),
  email: t('Email', 'Correo electrónico'),
  clinic_name: t('Clinic name', 'Nombre de la clínica'),
  today: t("Today's date", 'Fecha de hoy'),
}))
// The clinic's own fields (Settings > Custom fields) as {{attr_<key>}}, for
// the template builder only: filling a document never needs the list, and
// the public form page has no session to read it with.
const customMergeFields = ref<{ key: string; label: string }[]>([])
onMounted(async () => {
  if (props.mode !== 'build') return
  const { data } = await useSupabaseClient().from('patient_attributes').select('key, label').is('archived_at', null).order('section', { ascending: false }).order('position')
  customMergeFields.value = (data ?? []).map((a) => ({ key: patientAttributeMergeToken(a.key), label: a.label }))
})

// Keyed by LINKABLE_PATIENT_FIELDS -- a key missing here renders as a bare
// "Link to:" with nothing after it, which is how the two name fields first
// appeared when they were added to that list alone.
const LINKABLE_FIELD_LABELS = computed<Record<string, string>>(() => ({
  first_name: t('First name', 'Nombre'),
  last_name: t('Last name', 'Apellidos'),
  date_of_birth: t('Date of birth', 'Fecha de nacimiento'),
  email: t('Email', 'Correo electrónico'),
  address: t('Address', 'Dirección'),
  city: t('City', 'Ciudad'),
  postal_code: t('Postal code', 'Código postal'),
  country: t('Country', 'País'),
  national_id: t('National ID', 'DNI/NIE'),
  occupation: t('Occupation', 'Ocupación'),
  gender: t('Gender', 'Género'),
  emergency_contact: t('Emergency contact', 'Contacto de emergencia'),
  sms_consent: t('Agrees to text messages', 'Acepta recibir SMS'),
}))

// Build mode: which field's settings are open. One at a time; a field just
// added opens, so what it needs (options, a diagram) is in front of you.
const openId = ref<string | null>(null)
function toggleOpen(id: string) {
  openId.value = openId.value === id ? null : id
}
const rowIconBtn = 'flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11'
const FILL_FROM_HELP = computed(() =>
  t(
    'Joins this field to a question on one of your Documents forms (the anamnesis, for example). If the patient has already filled in that form, the field opens with what they answered when the note is opened, and nobody has to ask again. If not, it opens empty.',
    'Une este campo con una pregunta de un formulario de Documentos (por ejemplo, la anamnesis). Si el paciente ya rellenó ese formulario, al abrir la nota el campo sale con lo que contestó, y no hay que volver a preguntárselo. Si no lo rellenó, sale vacío.',
  ),
)
/** The line under a field's name: its type, then whatever it is linked to. */
function subtitle(field: DocField): string {
  const parts = [FIELD_TYPE_LABELS.value[field.type]]
  if (field.type === 'choice') {
    const n = (field.options ?? []).length
    parts.push(n === 1 ? t('1 option', '1 opción') : t(`${n} options`, `${n} opciones`))
  }
  if (field.required && !isNote.value) parts.push(t('required', 'obligatorio'))
  if (field.fillFrom) {
    const source = (props.answerSources ?? []).find((x) => x.key === field.fillFrom)
    parts.push(source ? t(`linked with «${source.label}»`, `vinculado con «${source.label}»`) : t('linked with a form answer', 'vinculado con una respuesta'))
  }
  if (field.remember) parts.push(t('remembers the last note', 'recuerda la última nota'))
  if (field.patientField && !isNote.value) {
    const label = LINKABLE_FIELD_LABELS.value[field.patientField] ?? field.patientField
    parts.push(t(`linked with «${label}»`, `vinculado con «${label}»`))
  }
  if (field.type === 'short_text' && field.format) parts.push(FORMAT_LABELS.value[field.format])
  const controller = controllerOf(field)
  if (controller && !isNote.value) {
    const label = shortLabel(controller.label)
    parts.push(t(`shown if «${label}»`, `se muestra si «${label}»`))
  }
  return parts.join(' · ')
}

const FORMAT_LABELS = computed<Record<DocAnswerFormat, string>>(() => ({
  number: t('Number', 'Número'),
  email: t('Email', 'Correo electrónico'),
  phone: t('Phone', 'Teléfono'),
}))

function shortLabel(label: string): string {
  const one = label.replace(/\s+/g, ' ').trim()
  return one.length > 48 ? `${one.slice(0, 47).trimEnd()}…` : one || t('untitled question', 'pregunta sin título')
}

// "If yes, how many times a week?" (utils/docVisibility.ts). Filling in, a
// block whose condition is not met is not on the page, and every change
// clears the answers of whatever it hid -- so a patient who said Yes, wrote
// "3", then changed to No does not send the 3.
const shown = computed(() => (props.mode === 'fill' ? docFieldVisibility(props.fields) : null))

function controllerOf(field: DocField): DocField | undefined {
  const id = field.showIf?.field
  return id ? props.fields.find((f) => f.id === id) : undefined
}

function setShowIf(index: number, controllerId: string) {
  const field = props.fields[index]
  if (!controllerId) {
    const { showIf: _gone, ...rest } = field
    emit('update:fields', props.fields.map((f, i) => (i === index ? rest : f)))
    return
  }
  const controller = props.fields.find((f) => f.id === controllerId)
  // The first option is the usual case ("Yes"), and a choice with nothing
  // ticked would read as "any answer".
  update(index, { showIf: { field: controllerId, options: controller?.type === 'choice' ? (controller.options ?? []).slice(0, 1) : [] } })
}

function toggleShowIfOption(index: number, option: string) {
  const rule = props.fields[index].showIf
  if (!rule) return
  const options = rule.options ?? []
  update(index, { showIf: { ...rule, options: options.includes(option) ? options.filter((o) => o !== option) : [...options, option] } })
}

function update(index: number, patch: Partial<DocField>) {
  let next = props.fields.map((f, i) => (i === index ? { ...f, ...patch } : f))
  if (props.mode === 'fill') next = clearHiddenDocAnswers(next)
  emit('update:fields', next)
}

function move(index: number, dir: -1 | 1) {
  const next = [...props.fields]
  const target = index + dir
  if (target < 0 || target >= next.length) return
  ;[next[index], next[target]] = [next[target], next[index]]
  emit('update:fields', next)
}

const draggedIndex = ref<number | null>(null)

function onDragStart(index: number) {
  draggedIndex.value = index
}

function onDragOver(index: number) {
  if (draggedIndex.value === null || draggedIndex.value === index) return
  const next = [...props.fields]
  const [moved] = next.splice(draggedIndex.value, 1)
  next.splice(index, 0, moved)
  draggedIndex.value = index
  emit('update:fields', next)
}

function onDragEnd() {
  draggedIndex.value = null
}

// A new id, or Vue's :key would collide and the two blocks would share
// state -- typing in one would type in the other.
function duplicate(index: number) {
  const source = props.fields[index]
  const copy: DocField = { ...source, id: crypto.randomUUID(), options: source.options ? [...source.options] : undefined }
  const next = [...props.fields]
  next.splice(index + 1, 0, copy)
  emit('update:fields', next)
}

const { ask } = useConfirm()
async function remove(index: number) {
  // Only asks once the block has something in it. Confirming the removal of
  // an empty block someone just added by mistake is noise; losing a written
  // question with its options to a mis-click is not.
  const field = props.fields[index]
  const hasContent = field.label.trim() !== '' || (field.options ?? []).length > 0
  if (hasContent && !(await ask({ title: t('Remove this block?', '¿Eliminar este bloque?'), confirmLabel: t('Remove', 'Eliminar'), danger: true }))) return
  emit(
    'update:fields',
    dropDocShowIf(
      props.fields.filter((_, i) => i !== index),
      field.id,
    ),
  )
}

function addBlock(type: DocFieldType) {
  const field = newField(type)
  emit('update:fields', [...props.fields, field])
  openId.value = field.id
}

function insertMergeField(index: number, key: string) {
  update(index, { label: `${props.fields[index].label}{{${key}}}` })
}

function addOption(index: number) {
  const options = [...(props.fields[index].options ?? [])]
  options.push(`${t('Option', 'Opción')} ${options.length + 1}`)
  update(index, { options })
}

// A block shown "if «this» is Yes" names the option by its words, so
// renaming or removing the option takes the condition with it.
function updateOption(index: number, optIndex: number, value: string) {
  const field = props.fields[index]
  const options = [...(field.options ?? [])]
  const from = options[optIndex]
  options[optIndex] = value
  const next = props.fields.map((f, i) => (i === index ? { ...f, options } : f))
  emit('update:fields', followDocOptionChange(next, field.id, from, value))
}

function removeOption(index: number, optIndex: number) {
  const field = props.fields[index]
  const from = (field.options ?? [])[optIndex]
  const options = (field.options ?? []).filter((_, i) => i !== optIndex)
  const next = props.fields.map((f, i) => (i === index ? { ...f, options } : f))
  emit('update:fields', followDocOptionChange(next, field.id, from, null))
}

function selectChoice(index: number, option: string) {
  update(index, { value: option })
}

function toggleChoiceOption(index: number, option: string) {
  const current = Array.isArray(props.fields[index].value) ? [...(props.fields[index].value as string[])] : []
  const i = current.indexOf(option)
  if (i === -1) current.push(option)
  else current.splice(i, 1)
  update(index, { value: current })
}

// "Other" is represented as a value not present in `options`, rather than a
// separate field -- for multi-select that's whichever array entry isn't a
// known option, for single-select it's the value itself.
function isOtherActive(field: DocField): boolean {
  const options = field.options ?? []
  if (field.multiple) return Array.isArray(field.value) && (field.value as string[]).some((v) => !options.includes(v))
  return typeof field.value === 'string' && !options.includes(field.value)
}

function otherText(field: DocField): string {
  const options = field.options ?? []
  if (field.multiple) return (Array.isArray(field.value) ? (field.value as string[]) : []).find((v) => !options.includes(v)) ?? ''
  return typeof field.value === 'string' && !options.includes(field.value) ? field.value : ''
}

function toggleOther(index: number) {
  const field = props.fields[index]
  const options = field.options ?? []
  if (field.multiple) {
    const arr = Array.isArray(field.value) ? [...(field.value as string[])] : []
    const oi = arr.findIndex((v) => !options.includes(v))
    if (oi === -1) arr.push('')
    else arr.splice(oi, 1)
    update(index, { value: arr })
  } else {
    update(index, { value: isOtherActive(field) ? null : '' })
  }
}

function updateOtherText(index: number, text: string) {
  const field = props.fields[index]
  const options = field.options ?? []
  if (field.multiple) {
    const arr = Array.isArray(field.value) ? [...(field.value as string[])] : []
    const oi = arr.findIndex((v) => !options.includes(v))
    if (oi === -1) arr.push(text)
    else arr[oi] = text
    update(index, { value: arr })
  } else {
    update(index, { value: text })
  }
}

const showAddMenu = ref(false)
const addMenuRoot = ref<HTMLElement | null>(null)
useDismissOnOutside(addMenuRoot, showAddMenu)
const addMenuEl = ref<HTMLElement | null>(null)

// On a tablet the button often sits at the bottom of the screen, so the list
// it opens starts below the fold; bring it into view rather than leave the
// tap looking like it did nothing.
async function toggleAddMenu() {
  showAddMenu.value = !showAddMenu.value
  if (!showAddMenu.value) return
  await nextTick()
  addMenuEl.value?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
}

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <div :class="mode === 'build' ? 'flex flex-col' : 'space-y-4'">
    <template v-for="(field, i) in fields" :key="field.id">
      <div v-if="mode === 'build' || shown?.get(field.id) !== false" :data-doc-field="field.id">
        <!-- Build mode (canvas «Ajustes 8»): one row per field -- a grey tile
             with its type, its name, a line saying what it is and where it is
             linked -- and the rest of its settings under it when opened. -->
        <div
          v-if="mode === 'build'"
          class="border-t border-line-row"
          :class="{ 'opacity-40': draggedIndex === i }"
          data-cy="doc-field-row"
          :data-type="field.type"
          @dragover.prevent="onDragOver(i)"
          @drop.prevent
        >
          <div class="flex min-h-[56px] items-center gap-3 py-2">
            <span
              draggable="true"
              class="flex h-[34px] w-5 shrink-0 cursor-grab select-none items-center justify-center text-ink-faint hover:text-ink-700 active:cursor-grabbing"
              :title="t('Drag to reorder', 'Arrastrar para reordenar')"
              @dragstart="onDragStart(i)"
              @dragend="onDragEnd"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
            </span>
            <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl bg-surface-subtle text-ink-muted" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path :d="TYPE_ICONS[field.type]" /></svg>
            </span>
            <span class="flex min-w-0 flex-1 flex-col">
              <textarea
                v-if="field.type === 'text'"
                :value="field.label"
                rows="2"
                :placeholder="t('Text content…', 'Contenido de texto…')"
                :aria-label="FIELD_TYPE_LABELS[field.type]"
                class="w-full resize-y rounded-ctl border border-transparent bg-transparent px-1.5 py-1 text-[14.5px] text-ink-900 hover:border-line-control focus:border-ink-500 focus:outline-none"
                @input="update(i, { label: ($event.target as HTMLTextAreaElement).value })"
              ></textarea>
              <input
                v-else
                :value="field.label"
                type="text"
                :placeholder="field.type === 'heading' ? t('Heading text…', 'Texto del título…') : t('Question / label…', 'Pregunta / etiqueta…')"
                :aria-label="FIELD_TYPE_LABELS[field.type]"
                class="h-8 w-full rounded-ctl border border-transparent bg-transparent px-1.5 text-[14.5px] text-ink-900 hover:border-line-control focus:border-ink-500 focus:outline-none"
                :class="field.type === 'heading' ? 'font-medium' : ''"
                @input="update(i, { label: ($event.target as HTMLInputElement).value })"
              />
              <button type="button" class="self-start px-1.5 text-left text-[12.5px] text-ink-muted hover:text-ink-700" data-cy="doc-field-subtitle" @click="toggleOpen(field.id)">{{ subtitle(field) }}</button>
            </span>
            <span class="flex shrink-0 items-center">
              <button type="button" :class="rowIconBtn" :aria-expanded="openId === field.id" :aria-label="t('Field settings', 'Ajustes del campo')" :title="t('Field settings', 'Ajustes del campo')" data-cy="doc-field-open" @click="toggleOpen(field.id)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" :class="openId === field.id ? 'rotate-180' : ''"><path d="M6 9l6 6 6-6" /></svg>
              </button>
              <button type="button" :class="rowIconBtn" :aria-label="t('Duplicate block', 'Duplicar bloque')" :title="t('Duplicate', 'Duplicar')" data-cy="doc-field-duplicate" @click="duplicate(i)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 9h10v10H9zM5 15V5h10" /></svg>
              </button>
              <button type="button" :class="rowIconBtn" :aria-label="t('Remove block', 'Eliminar bloque')" :title="t('Delete', 'Eliminar')" data-cy="doc-field-remove" @click="remove(i)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
              </button>
            </span>
          </div>

          <div v-if="openId === field.id" class="mb-3 ml-[68px] flex flex-col gap-2.5 text-[13.5px] text-ink-700" data-cy="doc-field-settings">
            <div v-if="field.type === 'choice'" class="flex flex-col gap-1.5">
              <div v-for="(opt, oi) in field.options ?? []" :key="oi" class="flex items-center gap-1.5">
                <input
                  :value="opt"
                  type="text"
                  class="h-8 w-full max-w-[360px] rounded-ctl border border-line-control bg-surface px-2.5 text-[13.5px] focus:border-ink-500 focus:outline-none"
                  @input="updateOption(i, oi, ($event.target as HTMLInputElement).value)"
                />
                <button type="button" class="flex h-7 w-7 items-center justify-center rounded-ctl text-ink-faint hover:bg-surface-subtle hover:text-ink-900" :aria-label="t('Remove option', 'Quitar opción')" @click="removeOption(i, oi)">✕</button>
              </div>
              <button type="button" class="self-start text-[13px] text-ink-700 hover:text-ink-900" @click="addOption(i)">+ {{ t('Add option', 'Añadir opción') }}</button>
              <label class="flex items-center gap-2">
                <input type="checkbox" :checked="field.multiple" class="h-4 w-4 accent-ink-900" @change="update(i, { multiple: ($event.target as HTMLInputElement).checked, value: ($event.target as HTMLInputElement).checked ? [] : null })" />
                {{ t('Allow multiple selections', 'Permitir varias selecciones') }}
              </label>
              <label class="flex items-center gap-2">
                <input type="checkbox" :checked="field.allowOther" class="h-4 w-4 accent-ink-900" @change="update(i, { allowOther: ($event.target as HTMLInputElement).checked })" />
                {{ t('Allow "Other" (free text)', 'Permitir "Otro" (texto libre)') }}
              </label>
            </div>

            <DocImagePicker v-if="field.type === 'drawable_image'" :image-path="field.imagePath ?? null" @update:image-path="(p) => update(i, { imagePath: p ?? undefined })" />

            <select
              v-if="STATIC_BLOCK_TYPES.includes(field.type) && !isNote"
              class="h-8 max-w-[300px] rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700"
              data-cy="doc-field-merge"
              @change="
                (e) => {
                  const v = (e.target as HTMLSelectElement).value
                  if (v) insertMergeField(i, v)
                  ;(e.target as HTMLSelectElement).value = ''
                }
              "
            >
              <option value="">+ {{ t('Insert field', 'Insertar campo') }}</option>
              <option v-for="f in DOC_MERGE_FIELDS" :key="f.key" :value="f.key">{{ MERGE_FIELD_LABELS[f.key] }}</option>
              <optgroup v-if="customMergeFields.length" :label="t('Custom fields', 'Campos personalizados')">
                <option v-for="f in customMergeFields" :key="f.key" :value="f.key">{{ f.label }}</option>
              </optgroup>
            </select>
            <label v-else-if="!STATIC_BLOCK_TYPES.includes(field.type) && !isNote" class="flex items-center gap-2">
              <input type="checkbox" :checked="field.required" class="h-4 w-4 accent-ink-900" data-cy="doc-field-required" @change="update(i, { required: ($event.target as HTMLInputElement).checked })" />
              {{ t('Required', 'Obligatorio') }}
            </label>

            <template v-if="isNote && !STATIC_BLOCK_TYPES.includes(field.type) && field.type !== 'signature'">
              <div v-if="field.type !== 'drawable_image'" class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span class="flex items-center gap-1">
                  {{ t('Link with a form answer', 'Vincular con respuesta del formulario') }}
                  <UiHelpIcon :text="FILL_FROM_HELP" />
                </span>
                <select
                  :value="field.fillFrom ?? ''"
                  :aria-label="t('Link with a form answer', 'Vincular con respuesta del formulario')"
                  class="h-8 max-w-full rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-900"
                  data-cy="note-field-fill-from"
                  @change="update(i, { fillFrom: ($event.target as HTMLSelectElement).value || undefined })"
                >
                  <option value="">{{ t('Not linked', 'Sin vincular') }}</option>
                  <option v-for="source in answerSources ?? []" :key="source.key" :value="source.key">{{ source.form }} › {{ source.label }}</option>
                </select>
              </div>
              <label class="flex items-center gap-2">
                <input type="checkbox" :checked="field.remember" class="h-4 w-4 accent-ink-900" data-cy="note-field-remember" @change="update(i, { remember: ($event.target as HTMLInputElement).checked || undefined })" />
                {{ t('Start from the last note', 'Recordar de la última nota') }}
                <UiHelpIcon :text="t('The field starts with what was written in it on the patient\'s last note, to change only what is different today.', 'El campo sale con lo que se escribió en él en la última nota del paciente, para cambiar solo lo que hoy es distinto.')" />
              </label>
            </template>

            <div v-if="LINKABLE_FIELD_TYPES.includes(field.type) && !isNote">
              <select
                :value="field.patientField ?? ''"
                class="h-8 max-w-[300px] rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-900"
                data-cy="doc-field-patient-link"
                @change="update(i, { patientField: ($event.target as HTMLSelectElement).value || undefined })"
              >
                <option value="">{{ t("Don't link to a patient field", 'No vincular a un campo del paciente') }}</option>
                <option v-for="f in LINKABLE_PATIENT_FIELDS" :key="f.key" :value="f.key">{{ t('Link to', 'Vincular a') }}: {{ LINKABLE_FIELD_LABELS[f.key] }}</option>
              </select>
            </div>

            <div v-if="field.type === 'checkbox' && !isNote && offersSmsConsentLink">
              <select
                :value="field.patientField ?? ''"
                class="h-8 max-w-[300px] rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-900"
                data-cy="doc-field-sms-consent-link"
                @change="update(i, { patientField: ($event.target as HTMLSelectElement).value || undefined })"
              >
                <option value="">{{ t("Don't link to a patient field", 'No vincular a un campo del paciente') }}</option>
                <option value="sms_consent">{{ t('Link to', 'Vincular a') }}: {{ LINKABLE_FIELD_LABELS.sms_consent }}</option>
              </select>
            </div>

            <label v-if="field.type === 'short_text' && !isNote" class="flex flex-wrap items-center gap-2">
              {{ t('Answer is', 'La respuesta es') }}
              <select
                :value="field.format ?? ''"
                class="h-8 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-900"
                data-cy="doc-field-format"
                @change="update(i, { format: (($event.target as HTMLSelectElement).value || undefined) as DocAnswerFormat | undefined })"
              >
                <option value="">{{ t('any text', 'texto libre') }}</option>
                <option value="number">{{ t('a number', 'un número') }}</option>
                <option value="email">{{ t('an email', 'un correo electrónico') }}</option>
                <option value="phone">{{ t('a phone number', 'un teléfono') }}</option>
              </select>
            </label>

            <div v-if="!isNote && docShowIfControllers(fields, i).length" class="flex flex-col gap-1.5" data-cy="doc-field-show-if">
              <label class="flex flex-wrap items-center gap-2">
                {{ t('Show', 'Mostrar') }}
                <select
                  :value="field.showIf?.field ?? ''"
                  class="h-8 max-w-full rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-900"
                  data-cy="doc-field-show-if-question"
                  @change="setShowIf(i, ($event.target as HTMLSelectElement).value)"
                >
                  <option value="">{{ t('always', 'siempre') }}</option>
                  <option v-for="c in docShowIfControllers(fields, i)" :key="c.id" :value="c.id">{{ t(`only if «${shortLabel(c.label)}»`, `solo si «${shortLabel(c.label)}»`) }}</option>
                </select>
              </label>
              <div v-if="controllerOf(field)?.type === 'choice'" class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span class="text-ink-muted">{{ t('is answered', 'se responde') }}</span>
                <label v-for="opt in controllerOf(field)?.options ?? []" :key="opt" class="flex items-center gap-1.5">
                  <input type="checkbox" :checked="field.showIf?.options?.includes(opt)" class="h-4 w-4 accent-ink-900" data-cy="doc-field-show-if-option" @change="toggleShowIfOption(i, opt)" />
                  {{ opt }}
                </label>
                <span v-if="!field.showIf?.options?.length" class="text-ink-muted">({{ t('any answer', 'cualquier respuesta') }})</span>
              </div>
              <p v-else-if="controllerOf(field)?.type === 'checkbox'" class="text-ink-muted">{{ t('is ticked', 'está marcada') }}</p>
            </div>

            <span class="flex gap-1">
              <button type="button" class="h-7 rounded-ctl px-2 text-[12.5px] text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-30" :disabled="i === 0" @click="move(i, -1)">↑ {{ t('Move up', 'Subir') }}</button>
              <button type="button" class="h-7 rounded-ctl px-2 text-[12.5px] text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-30" :disabled="i === fields.length - 1" @click="move(i, 1)">↓ {{ t('Move down', 'Bajar') }}</button>
            </span>
          </div>
        </div>

        <!-- Fill mode: answer the block -->
        <div v-else>
          <p
            v-if="field.origin"
            class="mb-1 inline-flex items-center rounded-pill px-2 py-0.5 text-[11.5px] font-normal"
            :class="field.origin === 'patient' ? 'bg-warning-bg text-warning-text' : 'bg-chip-bg text-ink-muted'"
            data-cy="note-field-origin"
            :data-origin="field.origin"
          >
            {{ field.origin === 'patient' ? t('From the patient', 'Del paciente') : t('From the last note', 'De la última nota') }}
          </p>
          <h2 v-if="field.type === 'heading'" class="text-lg font-semibold text-ink-900">{{ field.label }}</h2>
          <p v-else-if="field.type === 'text'" class="whitespace-pre-wrap text-sm text-ink-700">{{ field.label }}</p>

          <div v-else-if="field.type === 'checkbox'">
            <label class="flex items-start gap-2 text-sm text-ink-700">
              <input
                type="checkbox"
                :checked="!!field.value"
                class="mt-0.5 rounded border-line-control text-brand-text focus:ring-brand"
                @change="update(i, { value: ($event.target as HTMLInputElement).checked })"
              />
              {{ field.label }}<span v-if="field.required" class="text-danger-text">*</span>
            </label>
          </div>

          <div v-else-if="field.type === 'choice'">
            <label class="block text-sm font-normal text-ink-700">
              {{ field.label }}<span v-if="field.required" class="text-danger-text">*</span>
            </label>
            <div class="mt-1.5 space-y-1.5">
              <label v-for="(opt, oi) in field.options ?? []" :key="oi" class="flex items-center gap-2 text-sm text-ink-700">
                <input
                  v-if="field.multiple"
                  type="checkbox"
                  :checked="Array.isArray(field.value) && (field.value as string[]).includes(opt)"
                  class="rounded border-line-control text-brand-text focus:ring-brand"
                  @change="toggleChoiceOption(i, opt)"
                />
                <input
                  v-else
                  type="radio"
                  :name="field.id"
                  :checked="field.value === opt"
                  class="border-line-control text-brand-text focus:ring-brand"
                  @change="selectChoice(i, opt)"
                />
                {{ opt }}
              </label>
              <div v-if="field.allowOther">
                <label class="flex items-center gap-2 text-sm text-ink-700">
                  <input
                    v-if="field.multiple"
                    type="checkbox"
                    :checked="isOtherActive(field)"
                    class="rounded border-line-control text-brand-text focus:ring-brand"
                    @change="toggleOther(i)"
                  />
                  <input
                    v-else
                    type="radio"
                    :name="field.id"
                    :checked="isOtherActive(field)"
                    class="border-line-control text-brand-text focus:ring-brand"
                    @change="toggleOther(i)"
                  />
                  {{ t('Other', 'Otro') }}
                </label>
                <input
                  v-if="isOtherActive(field)"
                  type="text"
                  :value="otherText(field)"
                  :placeholder="t('Please specify…', 'Por favor, especifica…')"
                  class="mt-1 w-full rounded-md border border-line-control px-2 py-1 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                  @input="updateOtherText(i, ($event.target as HTMLInputElement).value)"
                />
              </div>
            </div>
          </div>

          <div v-else-if="field.type === 'scale'">
            <label class="block text-sm font-normal text-ink-700">
              {{ field.label }}<span v-if="field.required" class="text-danger-text">*</span>
            </label>
            <div class="mt-1.5 flex flex-wrap gap-1.5">
              <button
                v-for="n in 11"
                :key="n"
                type="button"
                class="h-8 w-8 rounded-md border text-sm font-normal touch:h-10 touch:w-10"
                :class="field.value === n - 1 ? 'border-brand bg-brand text-brand-on' : 'border-line-control text-ink-700 hover:border-brand'"
                @click="update(i, { value: n - 1 })"
              >
                {{ n - 1 }}
              </button>
            </div>
          </div>

          <div v-else-if="field.type === 'rating'">
            <label class="block text-sm font-normal text-ink-700">
              {{ field.label }}<span v-if="field.required" class="text-danger-text">*</span>
            </label>
            <div class="mt-1.5 flex gap-1">
              <button
                v-for="n in 5"
                :key="n"
                type="button"
                class="text-2xl leading-none"
                :class="typeof field.value === 'number' && field.value >= n ? 'text-amber-400' : 'text-ink-faint hover:text-amber-300'"
                @click="update(i, { value: n })"
              >
                ★
              </button>
            </div>
          </div>

          <div v-else>
            <label :for="`${fieldId}-field-${field.id}`" class="block text-sm font-normal text-ink-700">
              {{ field.label }}<span v-if="field.required" class="text-danger-text">*</span>
            </label>
            <textarea :id="`${fieldId}-field-${field.id}`"
              v-if="field.type === 'long_text'"
              :value="field.value as string"
              rows="3"
              class="mt-1 w-full rounded-md border border-line-control px-3 py-1.5 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
              @input="update(i, { value: ($event.target as HTMLTextAreaElement).value })"
            ></textarea>
            <DocDateInput
              v-else-if="field.type === 'date'"
              :model-value="field.value as string | null"
              @update:model-value="(v) => update(i, { value: v })"
            />
            <SignaturePad
              v-else-if="field.type === 'signature'"
              :model-value="field.value as string | null"
              class="mt-1"
              @update:model-value="(v) => update(i, { value: v })"
            />
            <DocImageDraw
              v-else-if="field.type === 'drawable_image'"
              :model-value="field.value as string | null"
              :image-path="field.imagePath ?? null"
              class="mt-1"
              @update:model-value="(v) => update(i, { value: v })"
            />
            <input
              :id="`${fieldId}-field-${field.id}`"
              v-else
              :type="field.format === 'email' ? 'email' : field.format === 'phone' ? 'tel' : 'text'"
              :inputmode="field.format === 'number' ? 'decimal' : field.format === 'email' ? 'email' : field.format === 'phone' ? 'tel' : undefined"
              :autocomplete="field.format === 'email' ? 'email' : field.format === 'phone' ? 'tel' : undefined"
              :value="field.value as string"
              class="mt-1 w-full rounded-md border border-line-control px-3 py-1.5 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
              @input="update(i, { value: ($event.target as HTMLInputElement).value })"
            />
          </div>
        </div>
      </div>
    </template>

    <div v-if="mode === 'build'" ref="addMenuRoot" class="border-t border-line-row pt-3">
      <button type="button" class="inline-flex h-9 items-center gap-1.5 rounded-ctl px-2 text-[14px] text-ink-700 hover:bg-surface-subtle hover:text-ink-900 touch:h-11" :aria-expanded="showAddMenu" data-cy="doc-add-block" @click="toggleAddMenu">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        {{ t('Add field', 'Añadir campo') }}
      </button>
      <!-- In the flow, not `absolute`: the editor this sits in can be
           `overflow-hidden`, and a floating menu under the last row was
           clipped down to its top edge (doc-template-add-blocks.cy.ts). -->
      <div v-if="showAddMenu" ref="addMenuEl" class="mt-1 w-64 rounded-ctl border border-line bg-surface py-1 shadow-sm" data-cy="doc-add-block-menu">
        <button
          v-for="ft in FIELD_TYPES"
          :key="ft.type"
          type="button"
          class="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[14px] text-ink-700 hover:bg-surface-subtle touch:py-2.5"
          @click="addBlock(ft.type); showAddMenu = false"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class="text-ink-muted" aria-hidden="true"><path :d="TYPE_ICONS[ft.type]" /></svg>
          {{ FIELD_TYPE_LABELS[ft.type] }}
        </button>
      </div>
    </div>

    <p v-if="mode === 'build' && fields.length === 0" class="text-[13.5px] text-ink-muted">{{ t('No fields yet.', 'Aún no hay campos.') }}</p>
  </div>
</template>
