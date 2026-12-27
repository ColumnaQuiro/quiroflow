<script setup lang="ts">
// The body of a letter or a letter template: paragraphs, bold/italic/
// underline and lists, via execCommand. What it emits is the raw innerHTML;
// whoever saves it reduces it with sanitizeLetterHtml (utils/letters.ts),
// and what it is given is reduced the same way before it reaches innerHTML,
// because a body is written by any member through the Data API.
//
// `fields` adds the merge-field picker (Settings > Informes clínicos). A
// letter on the record is already filled in, so it has none: a token typed
// there would print as written. With fields, each {{key}} is shown as a chip
// with its name («Nombre del paciente», canvas «Ajustes 8») and turned back
// into {{key}} in what is emitted, so the stored body is unchanged. `readonly` shows the letter without the toolbar, for
// someone who may read it but not change it.
import { LETTER_MERGE_FIELDS } from '../../utils/docFields'
import { escapeLetterText, sanitizeLetterHtml } from '../../utils/letters'

const props = defineProps<{ modelValue: string; fields?: boolean; label?: string; readonly?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const t = useT()
const editorRef = ref<HTMLDivElement | null>(null)
let lastEmitted: string | null = null

const FIELD_LABEL = Object.fromEntries(LETTER_MERGE_FIELDS.map((f) => [f.key, f]))
const CHIP_CLASS = 'mx-px inline-block rounded-ctlSm border border-line bg-surface-subtle px-1.5 text-[13px] leading-[1.5] text-ink-800 align-baseline select-all'
const chipLabel = (key: string) => {
  const f = FIELD_LABEL[key]
  return f ? t(f.en, f.es) : key
}
function chipHtml(key: string) {
  return `<span contenteditable="false" data-field="${key}" data-cy="letter-field-chip" class="${CHIP_CLASS}">${escapeLetterText(chipLabel(key))}</span>`
}

function render(value: string) {
  if (!editorRef.value) return
  const html = sanitizeLetterHtml(value)
  editorRef.value.innerHTML = props.fields ? html.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => (FIELD_LABEL[key] ? chipHtml(key) : whole)) : html
}

// The editor's HTML with each chip back as its {{key}}, and without the
// zero-width spaces that keep the caret beside one.
function serialize(): string {
  const el = editorRef.value
  if (!el) return ''
  if (!props.fields) return el.innerHTML
  const clone = el.cloneNode(true) as HTMLElement
  clone.querySelectorAll('[data-field]').forEach((n) => n.replaceWith(document.createTextNode(`{{${n.getAttribute('data-field')}}}`)))
  return clone.innerHTML.replace(/\u200b/g, '')
}
onMounted(() => {
  render(props.modelValue)
  document.addEventListener('selectionchange', rememberSelection)
})
onUnmounted(() => document.removeEventListener('selectionchange', rememberSelection))
watch(
  () => props.modelValue,
  (value) => {
    if (value !== lastEmitted) render(value)
  },
)

function onInput() {
  lastEmitted = serialize()
  emit('update:modelValue', lastEmitted)
}

// The picker is a <select>, which takes focus and the caret with it; the
// last caret inside the editor is where a field goes.
let savedRange: Range | null = null
function rememberSelection() {
  const selection = window.getSelection()
  if (!selection || !selection.rangeCount || !editorRef.value) return
  const range = selection.getRangeAt(0)
  if (editorRef.value.contains(range.commonAncestorContainer)) savedRange = range.cloneRange()
}
function restoreSelection() {
  editorRef.value?.focus()
  const selection = window.getSelection()
  if (savedRange && selection) {
    selection.removeAllRanges()
    selection.addRange(savedRange)
  }
}

function exec(command: string) {
  restoreSelection()
  document.execCommand(command)
  onInput()
}

function onFocus() {
  // Enter makes a <p>, not a <div>: the same either way to the parser, but
  // the editor's own spacing is styled on paragraphs.
  document.execCommand('defaultParagraphSeparator', false, 'p')
}

function onKeydown(e: KeyboardEvent) {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return
  const key = e.key.toLowerCase()
  if (key === 'b' || key === 'i' || key === 'u') {
    e.preventDefault()
    exec({ b: 'bold', i: 'italic', u: 'underline' }[key] as string)
  }
}

// Plain text only: a paste from Word brings fonts, colours and tables a
// letter cannot print.
function onPaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text/plain') ?? ''
  e.preventDefault()
  if (!text) return
  document.execCommand('insertText', false, text)
  onInput()
}

const fieldChoice = ref('')
function insertField(key: string) {
  fieldChoice.value = ''
  if (!key) return
  restoreSelection()
  const el = editorRef.value
  if (!el) return
  const tmp = document.createElement('div')
  tmp.innerHTML = chipHtml(key)
  const chip = tmp.firstChild as HTMLElement
  // A zero-width space after it, so the caret has somewhere to stand.
  const after = document.createTextNode('\u200b')
  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null
  if (range && el.contains(range.commonAncestorContainer)) {
    range.deleteContents()
    range.insertNode(after)
    range.insertNode(chip)
  } else {
    const last = el.lastElementChild ?? el
    last.append(chip, after)
  }
  const caret = document.createRange()
  caret.setStart(after, 1)
  caret.collapse(true)
  selection?.removeAllRanges()
  selection?.addRange(caret)
  savedRange = caret.cloneRange()
  onInput()
}

const toolbarBtn = 'flex h-7 min-w-7 touch:h-10 touch:min-w-10 items-center justify-center rounded-ctlSm px-1.5 text-[13px] text-ink-600 hover:bg-line-faint'
</script>

<template>
  <div class="overflow-hidden rounded-ctl border border-line-control bg-surface">
    <div v-if="!readonly" class="flex flex-wrap items-center gap-1 border-b border-line-control bg-surface-subtle px-2 py-1.5" role="toolbar" :aria-label="t('Formatting', 'Formato')">
      <button type="button" :class="[toolbarBtn, 'font-semibold']" :title="t('Bold (Ctrl/Cmd + B)', 'Negrita (Ctrl/Cmd + B)')" @mousedown.prevent @click="exec('bold')">B</button>
      <button type="button" :class="[toolbarBtn, 'italic']" :title="t('Italic (Ctrl/Cmd + I)', 'Cursiva (Ctrl/Cmd + I)')" @mousedown.prevent @click="exec('italic')">I</button>
      <button type="button" :class="[toolbarBtn, 'underline']" :title="t('Underline (Ctrl/Cmd + U)', 'Subrayado (Ctrl/Cmd + U)')" @mousedown.prevent @click="exec('underline')">U</button>
      <span class="mx-1 h-4 w-px bg-line-control" aria-hidden="true"></span>
      <button type="button" :class="toolbarBtn" :title="t('Bulleted list', 'Lista con viñetas')" :aria-label="t('Bulleted list', 'Lista con viñetas')" @mousedown.prevent @click="exec('insertUnorderedList')">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" fill="currentColor" /><circle cx="4.5" cy="12" r="1" fill="currentColor" /><circle cx="4.5" cy="18" r="1" fill="currentColor" /></svg>
      </button>
      <button type="button" :class="toolbarBtn" :title="t('Numbered list', 'Lista numerada')" :aria-label="t('Numbered list', 'Lista numerada')" @mousedown.prevent @click="exec('insertOrderedList')">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10 6h10M10 12h10M10 18h10M4 4.5h1.5V9M4 9h3M4 14.5c.5-.7 2.8-.9 2.8.6 0 1-2.8 2-2.8 3.4h3" /></svg>
      </button>
      <!-- Native: it empties itself after each pick, and UiSelect would keep showing the pick. -->
      <select
        v-if="fields"
        v-model="fieldChoice"
        data-cy="letter-field-picker"
        class="ml-auto"
        :class="UI_CONTROL_SM_CLASS"
        :aria-label="t('Insert a detail', 'Insertar un dato')"
        @change="insertField(fieldChoice)"
      >
        <option value="">{{ t('+ Insert a detail…', '+ Insertar un dato…') }}</option>
        <option v-for="f in LETTER_MERGE_FIELDS" :key="f.key" :value="f.key">{{ t(f.en, f.es) }}{{ f.clinical ? ` (${t('clinical', 'clínico')})` : '' }}</option>
      </select>
    </div>
    <div
      ref="editorRef"
      data-cy="letter-body"
      :contenteditable="readonly ? 'false' : 'true'"
      role="textbox"
      :aria-readonly="readonly ? 'true' : undefined"
      aria-multiline="true"
      :aria-label="label ?? t('Clinical report', 'Informe clínico')"
      class="min-h-[320px] px-5 py-4 text-[14px] leading-relaxed text-ink-900 focus:outline-none [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-6"
      @input="onInput"
      @focus="onFocus"
      @keydown="onKeydown"
      @paste="onPaste"
    ></div>
  </div>
</template>
