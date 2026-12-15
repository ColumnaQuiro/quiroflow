<script setup lang="ts">
// Minimal rich-text editor for campaign emails: bold/italic/underline/link
// via execCommand (only ever produces a small, known set of tags -- a/b/i/u/
// img/div/br -- so the HTML it outputs is safe to render unescaped
// server-side, unlike a plain textarea which would let staff paste arbitrary
// markup; the paste handler below is what keeps that true, since a paste
// from Word or a web page would otherwise bring its own markup in) plus
// drag-and-drop/file-picker image upload and one-click patient-variable
// placeholders. Images upload to the public "campaign-images" bucket (not
// patient-files) -- email clients load the <img> src with no auth, so it
// can't be a signed URL that expires.
import { MAX_CAMPAIGN_IMAGE_BYTES as MAX_IMAGE_BYTES } from '~/composables/useCampaignImageUpload'

// `variables`: the merge fields the { } picker offers. Without it, the three
// the settings emails use (name, surname, email); the automation builder
// passes every field an automated email can resolve, grouped.
//
// A merge field shows as a chip while editing -- one piece, named in words,
// that cannot be half-deleted into "{{first_nam" -- and is written back as
// plain {{key}} text, so the stored HTML is exactly what it was before the
// chips existed and the send path never sees one.
import type { PickerVariable } from './VariablePicker.vue'

const props = defineProps<{ modelValue: string; variables?: PickerVariable[] }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const t = useT()
const { upload, uploading, error: uploadError } = useCampaignImageUpload()

const editorRef = ref<HTMLDivElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const dragOver = ref(false)

onMounted(() => {
  if (editorRef.value) editorRef.value.innerHTML = toEditor(props.modelValue)
})
watch(
  () => props.modelValue,
  (value) => {
    if (editorRef.value && fromEditor() !== value) editorRef.value.innerHTML = toEditor(value)
  },
)

function exec(command: string) {
  editorRef.value?.focus()
  document.execCommand(command)
  onInput()
}
// The dialog takes focus, and with it the editor's selection: kept here and
// put back before createLink, which links whatever is selected.
const { prompt: askText } = useConfirm()
async function insertLink() {
  const sel = window.getSelection()
  const range = sel && sel.rangeCount && editorRef.value?.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null
  const url = await askText({ title: t('Link URL', 'URL del enlace'), confirmLabel: t('Add link', 'Añadir enlace'), input: { type: 'url', placeholder: 'https://' } })
  if (!url) return
  editorRef.value?.focus()
  if (range) {
    const now = window.getSelection()
    now?.removeAllRanges()
    now?.addRange(range)
  }
  document.execCommand('createLink', false, withScheme(url))
  onInput()
}

// A URL typed or pasted without a scheme ("columnaquiro.com") becomes a
// relative link in the sent email and resolves against the mail client's own
// host, which goes nowhere.
function withScheme(url: string) {
  const trimmed = url.trim()
  // A merge field ({{form_link}}, {{booking_link}}) is each patient's own
  // address, filled in when the email goes out.
  if (/^\{\{\w+\}\}$/.test(trimmed)) return trimmed
  if (/^(https?:|mailto:|tel:)/i.test(trimmed)) return trimmed
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed)) return `mailto:${trimmed}`
  return `https://${trimmed}`
}

function looksLikeUrl(text: string) {
  const trimmed = text.trim()
  if (!trimmed || /\s/.test(trimmed)) return false
  return /^(https?:\/\/|mailto:|www\.)/i.test(trimmed) || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(trimmed)
}

function hasSelection() {
  const selection = window.getSelection()
  return Boolean(selection && !selection.isCollapsed && selection.toString().trim())
}

// Ctrl/Cmd+B/I/U already work in a contenteditable in every browser we
// support, but only because the browser decides to -- handling them here
// makes them ours, and gets the model updated on the same tick rather than
// whenever the browser's own input event lands. Ctrl/Cmd+K is the one people
// actually miss: there is no native equivalent.
function onKeydown(e: KeyboardEvent) {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return
  const key = e.key.toLowerCase()
  if (key === 'b' || key === 'i' || key === 'u') {
    e.preventDefault()
    exec({ b: 'bold', i: 'italic', u: 'underline' }[key] as string)
  } else if (key === 'k') {
    e.preventDefault()
    insertLink()
  }
}

// Paste does two things beyond the default.
//
// A URL pasted over selected text becomes a link on that text -- the thing
// every other editor does, and what staff expect when they highlight "book
// here" and paste the booking URL over it.
//
// Everything else is inserted as PLAIN TEXT. That is not tidiness: the body
// this editor produces is injected into the outgoing email unescaped, on the
// stated assumption that it only ever contains the small tag set these
// buttons produce. A paste from Word or a web page would break that
// assumption silently, and carries font and colour markup that renders badly
// in a mail client regardless.
function onPaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text/plain') ?? ''
  if (!text) return
  e.preventDefault()
  editorRef.value?.focus()
  if (looksLikeUrl(text) && hasSelection()) document.execCommand('createLink', false, withScheme(text))
  else document.execCommand('insertText', false, text)
  onInput()
}

function pickImage() {
  fileInputRef.value?.click()
}
async function onFileChosen(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (file) await uploadAndInsert(file)
  if (fileInputRef.value) fileInputRef.value.value = ''
}
function onDrop(e: DragEvent) {
  dragOver.value = false
  const file = e.dataTransfer?.files?.[0]
  if (file) uploadAndInsert(file)
}
async function uploadAndInsert(file: File) {
  const url = await upload(file)
  if (!url) return
  editorRef.value?.focus()
  document.execCommand('insertImage', false, url)
  onInput()
}

const fields = computed<PickerVariable[]>(
  () =>
    props.variables ?? [
      { key: 'first_name', label: t('First name', 'Nombre') },
      { key: 'last_name', label: t('Last name', 'Apellidos') },
      { key: 'email', label: t('Email', 'Correo electrónico') },
    ],
)

// ---- merge fields as chips

const CHIP = 'rounded-[5px] border border-brand-tintBorder bg-brand-tint px-1 text-[12px] font-normal text-brand-text whitespace-nowrap'
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const labelOf = (key: string) => fields.value.find((f) => f.key === key)?.label ?? key
function chipNode(key: string) {
  const span = document.createElement('span')
  span.dataset.var = key
  span.contentEditable = 'false'
  span.className = CHIP
  span.textContent = labelOf(key)
  return span
}
function toEditor(html: string) {
  return html.replace(/\{\{(\w+)\}\}/g, (_, key: string) => `<span data-var="${key}" contenteditable="false" class="${CHIP}">${escapeHtml(labelOf(key))}</span>`)
}
function fromEditor() {
  const el = editorRef.value
  if (!el) return ''
  if (!el.querySelector('[data-var]')) return el.innerHTML
  const copy = el.cloneNode(true) as HTMLElement
  copy.querySelectorAll<HTMLElement>('[data-var]').forEach((chip) => chip.replaceWith(document.createTextNode(`{{${chip.dataset.var}}}`)))
  return copy.innerHTML
}

// Put a chip where the caret is (or over `range`), and the caret after it.
function insertChip(key: string, range?: Range) {
  const el = editorRef.value
  if (!el) return
  const sel = window.getSelection()
  let r = range ?? (document.activeElement === el && sel && sel.rangeCount && el.contains(sel.getRangeAt(0).startContainer) ? sel.getRangeAt(0) : null)
  if (!r) {
    // Nowhere in the editor yet: at the end of it.
    r = document.createRange()
    r.selectNodeContents(el)
    r.collapse(false)
  }
  r.deleteContents()
  const chip = chipNode(key)
  // A space after it, so typing carries on outside the chip.
  const space = document.createTextNode('\u00a0')
  r.insertNode(space)
  r.insertNode(chip)
  const after = document.createRange()
  after.setStartAfter(space)
  after.collapse(true)
  sel?.removeAllRanges()
  sel?.addRange(after)
  el.focus()
  onInput()
}

// ---- the picker: from the toolbar, or by typing "{{"

const pickerButton = ref<HTMLButtonElement | null>(null)
const picker = ref<{ handleKey: (e: KeyboardEvent) => boolean } | null>(null)
const open = ref<null | { at: { x: number; y: number }; typed: boolean; query: string }>(null)
let savedRange: Range | null = null

// "{{" and the word after it, right before the caret, in the text node the caret is in.
function typedQuery(): { query: string; range: Range } | null {
  const sel = window.getSelection()
  if (!sel || !sel.isCollapsed || !sel.rangeCount) return null
  const node = sel.anchorNode
  if (!node || node.nodeType !== Node.TEXT_NODE || !editorRef.value?.contains(node)) return null
  const before = (node as Text).data.slice(0, sel.anchorOffset)
  const m = /\{\{(\w*)$/.exec(before)
  if (!m) return null
  const range = document.createRange()
  range.setStart(node, sel.anchorOffset - m[0].length)
  range.setEnd(node, sel.anchorOffset)
  return { query: m[1]!, range }
}
function caretPoint(range: Range) {
  const rect = range.getBoundingClientRect()
  if (rect.width || rect.height) return { x: rect.left, y: rect.bottom }
  const box = editorRef.value!.getBoundingClientRect()
  return { x: box.left + 12, y: box.top + 28 }
}
function openFromToolbar() {
  if (open.value) return (open.value = null)
  // Where the caret was, if it was in here; otherwise the field goes at the end.
  const sel = window.getSelection()
  const focused = document.activeElement === editorRef.value
  savedRange = focused && sel && sel.rangeCount && editorRef.value?.contains(sel.getRangeAt(0).startContainer) ? sel.getRangeAt(0).cloneRange() : null
  const r = pickerButton.value!.getBoundingClientRect()
  open.value = { at: { x: r.right - 300, y: r.bottom }, typed: false, query: '' }
}
function pick(key: string) {
  if (open.value?.typed) {
    const typed = typedQuery()
    open.value = null
    insertChip(key, typed?.range)
  } else {
    open.value = null
    insertChip(key, savedRange ?? undefined)
    savedRange = null
  }
}
function onEditorInput() {
  onInput()
  const typed = typedQuery()
  if (typed) open.value = { at: caretPoint(typed.range), typed: true, query: typed.query }
  else if (open.value?.typed) open.value = null
}
function onEditorKeydown(e: KeyboardEvent) {
  if (open.value?.typed && picker.value?.handleKey(e)) return
  onKeydown(e)
}

function onInput() {
  emit('update:modelValue', fromEditor())
}
// In script, not the template: a "{{" in template text would open an interpolation.
const fieldHint = computed(() => t('{ } Field, or typing {{, inserts their details.', '{ } Campo, o escribir {{, inserta sus datos.'))
</script>

<template>
  <div class="overflow-hidden rounded-ctl border border-line-control">
    <div class="flex flex-wrap items-center gap-1 border-b border-line-control bg-surface-subtle px-2 py-1.5">
      <button type="button" class="flex h-6 w-6 items-center justify-center rounded-ctlSm text-[13px] font-semibold text-ink-600 hover:bg-line-faint touch:h-10 touch:w-10" @click="exec('bold')">B</button>
      <button type="button" class="flex h-6 w-6 items-center justify-center rounded-ctlSm text-[13px] italic text-ink-600 hover:bg-line-faint touch:h-10 touch:w-10" @click="exec('italic')">I</button>
      <button type="button" class="flex h-6 w-6 items-center justify-center rounded-ctlSm text-[13px] underline text-ink-600 hover:bg-line-faint touch:h-10 touch:w-10" @click="exec('underline')">U</button>
      <span class="mx-1 h-4 w-px bg-line-control"></span>
      <button type="button" class="rounded-ctlSm px-2 py-1 text-[12px] font-normal text-ink-600 hover:bg-line-faint" :title="t('Link (Ctrl/Cmd + K)', 'Enlace (Ctrl/Cmd + K)')" @click="insertLink">{{ t('Link', 'Enlace') }}</button>
      <button type="button" class="rounded-ctlSm px-2 py-1 text-[12px] font-normal text-ink-600 hover:bg-line-faint" :disabled="uploading" @click="pickImage">
        {{ uploading ? t('Uploading…', 'Subiendo…') : t('Image', 'Imagen') }}
      </button>
      <input ref="fileInputRef" type="file" accept="image/*" class="hidden" @change="onFileChosen" />
      <button
        ref="pickerButton"
        type="button"
        class="ml-auto flex items-center gap-1.5 rounded-ctlSm px-2 py-1 text-[12px] font-normal text-ink-600 hover:bg-line-faint hover:text-brand-text touch:min-h-10"
        :aria-expanded="!!open"
        data-test="email-body-fields"
        @mousedown.prevent
        @click="openFromToolbar"
      ><span class="tabular-nums font-normal">{ }</span>{{ t('Field', 'Campo') }}</button>
    </div>
    <div
      ref="editorRef"
      data-test="email-body"
      contenteditable="true"
      class="min-h-[120px] px-3 py-2 text-[13.5px] font-normal text-ink-900 focus:outline-none [&_img]:max-w-full [&_a]:text-brand-text [&_a]:underline"
      :class="dragOver ? 'bg-brand-tint' : ''"
      @input="onEditorInput"
      @keydown="onEditorKeydown"
      @paste="onPaste"
      @dragover.prevent="dragOver = true"
      @dragleave="dragOver = false"
      @drop.prevent="onDrop"
    ></div>
    <AutomationsVariablePicker
      v-if="open"
      ref="picker"
      :variables="fields"
      :at="open.at"
      :searchable="!open.typed"
      :query="open.query"
      @pick="pick"
      @close="open = null"
    />
    <p v-if="uploadError" class="border-t border-line-control px-3 py-1.5 text-[11.5px] text-danger-text">{{ uploadError }}</p>
    <p class="border-t border-line-control px-3 py-1.5 text-[11px] text-ink-faint2">{{ fieldHint }} {{ t('Ctrl/Cmd + B, I, U for bold, italic and underline; Ctrl/Cmd + K, or paste a URL over selected text, to link it. Drag an image in, or use the Image button. Max', 'Ctrl/Cmd + B, I, U para negrita, cursiva y subrayado; Ctrl/Cmd + K, o pega una URL sobre el texto seleccionado, para enlazarlo. Arrastra una imagen, o usa el botón Imagen. Máx.') }} {{ (MAX_IMAGE_BYTES / (1024 * 1024)).toFixed(0) }} MB.</p>
  </div>
</template>
