<script setup lang="ts">
import {
  blockId,
  emailDesignHtml,
  emailDesignExcerpt,
  newEmailBlock,
  type EmailBlock,
  type EmailBlockType,
  type EmailDesign,
  type EmailBranding,
  type EmailTheme,
} from '~/utils/emailDesign'
import { HINT, LABEL, SECTION } from '~/utils/automationUi'

// The full-screen email editor, opened from an email step's drawer: the
// blocks on the left, the email itself in the middle -- the real HTML a
// patient receives, at 600px or a phone's 375px, filled with the example
// patient -- and the selected block's settings on the right.
//
// Nothing here is saved on its own: every change goes into the step's
// config.design in the automation's draft, the way every other edit on the
// page does, and the page's one Save writes it. Done returns to the flow.
//
// `field` edits a WhatsApp step's fallback email instead (config.fallback_email:
// "if it cannot go by WhatsApp, send this email"), in the same shape.

const props = defineProps<{ stepId: string; field?: 'fallback_email' }>()
const emit = defineEmits<{ close: [] }>()
const b = useBuilder()
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { fields, fillHtml, fillText, clinicName, logoUrl } = useMergeSamples()

const stepConfig = computed(() => b.stepsById.value.get(props.stepId)?.config ?? {})
const config = computed<Record<string, any>>(() => (props.field ? (stepConfig.value[props.field] ?? {}) : stepConfig.value))
/** A change to the email being edited: the step's own config, or its fallback email. */
function patchConfig(patch: Record<string, any>) {
  if (props.field) b.updateStepConfig(props.stepId, { [props.field]: { ...config.value, ...patch } })
  else b.updateStepConfig(props.stepId, patch)
}
const formTitle = computed(() => b.docTemplates.value.find((d) => d.id === config.value.doc_template_id)?.title ?? '')
const design = computed<EmailDesign>(() => config.value.design ?? { version: 1, blocks: [] })
const marketing = computed(() => !!b.draft.value.rule.is_marketing)

function setDesign(next: EmailDesign) {
  patchConfig({ design: next })
}
function setBlocks(blocks: EmailBlock[]) {
  setDesign({ ...design.value, blocks })
}

// ---- selection and the block list

const selectedId = ref<string | null>(design.value.blocks.find((x) => x.type === 'text')?.id ?? null)
const selected = computed(() => design.value.blocks.find((x) => x.id === selectedId.value) ?? null)
const selectedIndex = computed(() => design.value.blocks.findIndex((x) => x.id === selectedId.value))

function updateBlock(id: string, patch: Partial<EmailBlock>) {
  setBlocks(design.value.blocks.map((x) => (x.id === id ? ({ ...x, ...patch } as EmailBlock) : x)))
}
// A new block goes under the selected one; with nothing selected, above the
// footer if the email has one, so the footer stays last.
function addBlock(type: EmailBlockType) {
  const block = newEmailBlock(type, 'es')
  const blocks = [...design.value.blocks]
  let at = selectedId.value ? blocks.findIndex((x) => x.id === selectedId.value) + 1 : blocks.length
  if (!selectedId.value && blocks.at(-1)?.type === 'footer') at = blocks.length - 1
  blocks.splice(at, 0, block)
  setBlocks(blocks)
  selectedId.value = block.id
}
function move(id: string, delta: -1 | 1) {
  const blocks = [...design.value.blocks]
  const i = blocks.findIndex((x) => x.id === id)
  const j = i + delta
  if (i < 0 || j < 0 || j >= blocks.length) return
  ;[blocks[i], blocks[j]] = [blocks[j]!, blocks[i]!]
  setBlocks(blocks)
}
function duplicate(id: string) {
  const blocks = [...design.value.blocks]
  const i = blocks.findIndex((x) => x.id === id)
  if (i < 0) return
  const copy = { ...JSON.parse(JSON.stringify(blocks[i])), id: blockId() } as EmailBlock
  blocks.splice(i + 1, 0, copy)
  setBlocks(blocks)
  selectedId.value = copy.id
}
function remove(id: string) {
  const i = design.value.blocks.findIndex((x) => x.id === id)
  setBlocks(design.value.blocks.filter((x) => x.id !== id))
  if (selectedId.value === id) selectedId.value = design.value.blocks[Math.max(0, i - 1)]?.id ?? null
}

const BLOCK_LABEL: Record<EmailBlockType, readonly [string, string]> = {
  header: ['Header', 'Cabecera'],
  heading: ['Heading', 'Título'],
  text: ['Text', 'Texto'],
  image: ['Image', 'Imagen'],
  button: ['Button', 'Botón'],
  columns: ['Columns', 'Columnas'],
  divider: ['Divider', 'Separador'],
  spacer: ['Space', 'Espacio'],
  app_buttons: ['App buttons', 'Botones de la app'],
  footer: ['Footer', 'Pie'],
}
const BLOCKS: EmailBlockType[] = ['header', 'heading', 'text', 'image', 'button', 'columns', 'divider', 'spacer', 'app_buttons', 'footer']
// 24x24 line drawings of each block, stroke only, in the text colour.
const BLOCK_ICON: Record<EmailBlockType, string> = {
  header: 'M4 5h16v14H4zM4 10h16',
  heading: 'M6 5v14M18 5v14M6 12h12',
  text: 'M4 6h16M4 10h16M4 14h16M4 18h10',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-2 4 4M15.5 9.5h.01',
  button: 'M5 8h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2zM9 12h6',
  columns: 'M4 5h7v14H4zM13 5h7v14h-7z',
  divider: 'M4 12h16',
  spacer: 'M12 4v16M8.5 7.5L12 4l3.5 3.5M8.5 16.5L12 20l3.5-3.5',
  app_buttons: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2',
  footer: 'M4 5h16v14H4zM4 15h16',
}
/** What a block says, beside its kind: «Texto  Hola Lucía, te recordamos…». */
function excerpt(block: EmailBlock) {
  if (block.type === 'header') return logoUrl.value ? 'Logo' : clinicName.value
  if (block.type === 'heading' || block.type === 'text') return fillText(emailDesignExcerpt({ version: 1, blocks: [block] }))
  if (block.type === 'button') return fillText(block.text)
  if (block.type === 'image') return block.alt
  if (block.type === 'footer') return marketing.value || design.value.unsubscribe ? t('Unsubscribe', 'Darse de baja') : clinicName.value
  return ''
}

// ---- branding: the clinic's (BrandPanel changes it)

const clinicBranding = ref<EmailBranding | null>(null)
const { can } = usePermission()
const canManageEmail = computed(() => can('communication_config'))
onMounted(async () => {
  const { data } = await supabase.from('accounts').select('email_branding').eq('id', store.accountId!).maybeSingle()
  clinicBranding.value = (data?.email_branding as EmailBranding | null) ?? null
})
/** One of this email's own colours given up for the clinic's, or all of them. */
function clearOwnTheme(key?: keyof EmailTheme) {
  const rest = { ...(design.value.theme ?? {}) }
  if (key) Reflect.deleteProperty(rest, key)
  setDesign({ ...design.value, theme: key && Object.keys(rest).length ? rest : undefined })
}

// ---- dragging: a kind of block onto the email, or a block to another place

const dragging = ref<{ add: EmailBlockType } | { move: string } | null>(null)
/** The block it would land before; 'end' for after the last. */
const landAt = ref<string | null>(null)
function startDrag(e: DragEvent, what: NonNullable<typeof dragging.value>) {
  dragging.value = what
  e.dataTransfer?.setData('text/plain', 'block')
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove'
}
function endDrag() {
  dragging.value = null
  landAt.value = null
}
/** Above the middle of a block is before it; below, before the next one. */
function aim(id: string | null, e: DragEvent, el: Element | null) {
  if (!dragging.value) return
  e.preventDefault()
  const blocks = design.value.blocks
  const i = blocks.findIndex((x) => x.id === id)
  if (i < 0 || !el) {
    landAt.value = 'end'
    return
  }
  const box = el.getBoundingClientRect()
  landAt.value = e.clientY < box.top + box.height / 2 ? id : (blocks[i + 1]?.id ?? 'end')
}
function land(e: DragEvent) {
  const what = dragging.value
  const before = landAt.value
  endDrag()
  if (!what || !before) return
  e.preventDefault()
  const blocks = [...design.value.blocks]
  let block: EmailBlock
  if ('add' in what) block = newEmailBlock(what.add, 'es')
  else {
    const from = blocks.findIndex((x) => x.id === what.move)
    if (from < 0 || before === what.move) return
    block = blocks.splice(from, 1)[0]!
  }
  const at = blocks.findIndex((x) => x.id === before)
  blocks.splice(at < 0 ? blocks.length : at, 0, block)
  setBlocks(blocks)
  selectedId.value = block.id
}

// ---- the canvas: the real email, in a frame

const device = ref<'desktop' | 'mobile'>('desktop')
const railTab = ref<'blocks' | 'templates' | 'brand'>('blocks')
const frame = ref<HTMLIFrameElement | null>(null)
const stage = ref<HTMLElement | null>(null)
const frameHeight = ref(600)
const stageWidth = ref(900)

const html = computed(() =>
  fillHtml(
    emailDesignHtml(design.value, {
      clinicName: clinicName.value,
      logoUrl: logoUrl.value,
      branding: clinicBranding.value,
      unsubscribe: marketing.value || design.value.unsubscribe ? { page: '#', oneClick: '#' } : null,
      markBlocks: true,
    }),
  ),
)
const frameWidth = computed(() => (device.value === 'mobile' ? 375 : 664))
// A desktop email wider than the space left between the two panels (an iPad)
// is shown scaled down rather than cut off.
const scale = computed(() => Math.min(1, (stageWidth.value - 32) / frameWidth.value))

// The block under the pointer, the one selected (a black outline) and where
// a dragged one would land.
function editorStyle() {
  const ink = getComputedStyle(document.documentElement).getPropertyValue('--color-ink-900').trim()
  const line = '2px solid rgb(var(--qf-ink))'
  const at = dragging.value ? landAt.value : null
  const mark = !at ? '' : at === 'end' ? `[data-block]:last-child>td{border-bottom:${line}}` : `[data-block="${CSS.escape(at)}"]>td{border-top:${line}}`
  return `:root{--qf-ink:${ink}}[data-block]{cursor:pointer}[data-block]>td{outline:1px solid transparent;outline-offset:-1px;border-radius:8px}[data-block]:hover>td{outline-color:rgb(var(--qf-ink) / .25)}` +
    (selectedId.value ? `[data-block="${CSS.escape(selectedId.value)}"]>td{outline-color:rgb(var(--qf-ink))!important}` : '') +
    mark +
    'a{cursor:pointer}'
}
function measure() {
  const doc = frame.value?.contentDocument
  // The body's own height: the document's would be at least the frame's.
  if (doc?.body) frameHeight.value = Math.max(240, Math.ceil(doc.body.getBoundingClientRect().height))
}
// The first render loads the document; after that only the body is swapped,
// so the frame keeps its place instead of flashing white on every keystroke.
let ready = false
function onLoad() {
  const doc = frame.value?.contentDocument
  if (!doc) return
  ready = true
  const style = doc.createElement('style')
  style.id = 'qf-editor'
  style.textContent = editorStyle()
  doc.head.appendChild(style)
  doc.addEventListener('click', (e) => {
    e.preventDefault()
    const el = (e.target as Element | null)?.closest?.('[data-block]')
    if (el) selectedId.value = el.getAttribute('data-block')
  })
  doc.addEventListener('dragover', (e) => {
    const el = (e.target as Element | null)?.closest?.('[data-block]') ?? null
    aim(el?.getAttribute('data-block') ?? null, e, el)
  })
  doc.addEventListener('drop', land)
  measure()
}
watch(html, (next) => {
  const doc = frame.value?.contentDocument
  if (!ready || !doc?.body) return
  const parsed = new DOMParser().parseFromString(next, 'text/html')
  doc.body.setAttribute('style', parsed.body.getAttribute('style') ?? '')
  doc.body.innerHTML = parsed.body.innerHTML
  nextTick(measure)
})
watch([selectedId, landAt], () => {
  const el = frame.value?.contentDocument?.getElementById('qf-editor')
  if (el) el.textContent = editorStyle()
})
watch(device, () => nextTick(() => setTimeout(measure, 50)))
// Set once: a reactive srcdoc would reload the frame on every change.
const initialHtml = html.value

let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([entry]) => (stageWidth.value = entry!.contentRect.width))
  if (stage.value) observer.observe(stage.value)
})
onUnmounted(() => observer?.disconnect())

// ---- leaving

const panel = ref<HTMLElement | null>(null)
// Escape closes the editor, unless a picker or a field is using it.
useFocusTrap(panel, () => {
  if (!document.querySelector('[data-test="variable-picker"]')) emit('close')
})
const sendTestOpen = ref(false)
const senderOpen = ref(false)

// ---- the clinic's saved templates

const { templates, loaded: templatesLoaded, error: templatesError, load: loadTemplates, save: saveTemplate, remove: removeTemplate } = useEmailTemplates()
watch(railTab, (tab) => {
  if (tab === 'templates' && !templatesLoaded.value) loadTemplates()
})
function applyTemplate(next: EmailDesign, subject: string) {
  setDesign(next)
  // The template's subject only when this email has none yet: one already
  // written is the sender's, not the template's.
  if (!String(config.value.subject ?? '').trim() && subject) patchConfig({ subject })
  selectedId.value = next.blocks.find((x) => x.type === 'text')?.id ?? null
  railTab.value = 'blocks'
}
const saveOpen = ref(false)
const savedNote = ref('')
const savingTemplate = ref(false)
const saveError = ref('')
async function onSaveTemplate(name: string, replaceId: string | null) {
  savingTemplate.value = true
  saveError.value = ''
  // The clinic's branding is not copied in: a template follows the clinic's
  // current branding, like any email, unless this email changed it.
  const err = await saveTemplate({ name, subject: config.value.subject ?? '', design: design.value }, replaceId)
  savingTemplate.value = false
  if (err) {
    saveError.value = err
    return
  }
  saveOpen.value = false
  // Said beside the button, not in a toast: a toast sits over this header.
  savedNote.value = t(`Saved as "${name.trim()}"`, `Guardada como «${name.trim()}»`)
  setTimeout(() => (savedNote.value = ''), 4000)
}
async function onRemoveTemplate(id: string) {
  const err = await removeTemplate(id)
  if (err) savedNote.value = err
}
async function openSave() {
  saveError.value = ''
  if (!templatesLoaded.value) await loadTemplates()
  saveOpen.value = true
}
</script>

<template>
  <Teleport to="body">
    <div ref="panel" role="dialog" aria-modal="true" :aria-label="t('Email editor', 'Editor de email')" class="fixed inset-0 z-50 flex flex-col bg-surface text-[14px]" data-test="email-builder"> <!-- ui-primitives-ok: a full-screen editor, with its own bar -->
      <header class="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-4 py-3 sm:px-6">
        <UiBtn variant="ghost" class="-ml-2 !px-2" data-test="email-builder-back" @click="emit('close')"><UiChevron dir="left" />{{ t('Back to the flow', 'Volver al flujo') }}</UiBtn>
        <span class="h-5 w-px bg-line" aria-hidden="true" />
        <span class="min-w-0 truncate text-[14.5px] text-ink-muted">{{ b.draft.value.rule.name }}<span v-if="field" data-test="email-builder-fallback"> · {{ t('if it cannot go by WhatsApp', 'si no se puede por WhatsApp') }}</span></span>
        <span class="flex-1" />
        <span v-if="savedNote" class="text-[13px] text-ink-muted" role="status" data-test="email-template-saved">{{ savedNote }}</span>
        <span class="inline-flex gap-0.5" role="group" :aria-label="t('Preview size', 'Tamaño de la vista previa')">
          <!-- ui-primitives-ok: the two widths of the preview, the one on in grey -->
          <button type="button" class="h-9 rounded-ctl px-3 text-[14px] touch:h-11" :class="device === 'desktop' ? 'bg-surface-subtle text-ink-900' : 'text-ink-muted hover:text-ink-900'" :aria-pressed="device === 'desktop'" data-test="email-builder-desktop" @click="device = 'desktop'">{{ t('Desktop', 'Escritorio') }}</button>
          <!-- ui-primitives-ok: as above -->
          <button type="button" class="h-9 rounded-ctl px-3 text-[14px] touch:h-11" :class="device === 'mobile' ? 'bg-surface-subtle text-ink-900' : 'text-ink-muted hover:text-ink-900'" :aria-pressed="device === 'mobile'" data-test="email-builder-mobile" @click="device = 'mobile'">{{ t('Mobile', 'Móvil') }}</button>
        </span>
        <UiBtn data-test="email-builder-send-test" @click="sendTestOpen = true">{{ t('Send test', 'Enviar prueba') }}</UiBtn>
        <UiBtn variant="primary" data-test="email-builder-done" @click="emit('close')">{{ t('Done', 'Hecho') }}</UiBtn>
        <UiMenu :label="t('More for this email', 'Más de este email')" cy="email-builder-menu">
          <UiMenuItem v-if="canManageEmail" data-test="email-builder-save-template" @select="openSave">{{ t('Save as template', 'Guardar como plantilla') }}</UiMenuItem>
          <UiMenuItem data-test="email-builder-sender" @select="senderOpen = true">{{ t('Sender and replies', 'Remitente y respuestas') }}</UiMenuItem>
        </UiMenu>
      </header>

      <div class="grid shrink-0 items-start gap-x-4 gap-y-3 border-b border-line px-4 py-3.5 sm:px-6 md:grid-cols-[1.4fr_1fr]">
        <label :class="LABEL">
          {{ t('Subject', 'Asunto') }}
          <AutomationsMergeFieldInput :model-value="config.subject ?? ''" :variables="fields" :placeholder="t('What the patient sees in their inbox', 'Lo que el paciente ve en su bandeja')" test-id="email-builder-subject" @update:model-value="patchConfig({ subject: $event })" />
        </label>
        <label :class="LABEL">
          {{ t('Preview text', 'Texto de vista previa') }}
          <AutomationsMergeFieldInput :model-value="design.preheader ?? ''" :variables="fields" :placeholder="t('Shown after the subject in the inbox', 'Se ve tras el asunto en la bandeja')" test-id="email-builder-preheader" @update:model-value="setDesign({ ...design, preheader: $event })" />
        </label>
      </div>

      <div class="grid min-h-0 flex-1" :class="railTab === 'blocks' ? 'grid-cols-[230px_minmax(0,1fr)_280px] xl:grid-cols-[260px_minmax(0,1fr)_340px]' : 'grid-cols-[270px_minmax(0,1fr)_280px] xl:grid-cols-[300px_minmax(0,1fr)_340px]'">
        <!-- left: blocks, templates and branding -->
        <aside class="flex min-h-0 flex-col border-r border-line">
          <nav v-glide role="tablist" class="flex shrink-0 gap-6 border-b border-line px-5">
            <button v-for="x in [{ key: 'blocks', label: t('Blocks', 'Bloques') }, { key: 'templates', label: t('Templates', 'Plantillas') }, { key: 'brand', label: t('Branding', 'Marca') }]" :key="x.key" type="button" role="tab" :aria-selected="railTab === x.key" class="-mb-px h-11 border-b-2 text-[14.5px] font-normal" :class="railTab === x.key ? 'border-brand text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'" :data-test="`email-tab-${x.key}`" @click="railTab = x.key as 'blocks'">{{ x.label }}</button>
          </nav>
          <div class="min-h-0 flex-1 overflow-y-auto px-5 py-5">
            <div v-if="railTab === 'blocks'" class="flex flex-col gap-6">
              <div class="flex flex-col gap-1">
                <span :class="SECTION">{{ t('Drag onto the email', 'Arrastra al email') }}</span>
                <!-- ui-primitives-ok: a kind of block, dragged or pressed -->
                <button
                  v-for="type in BLOCKS"
                  :key="type"
                  type="button"
                  draggable="true"
                  class="-mx-2 flex h-9 cursor-grab items-center gap-3 rounded-ctl px-2 text-left text-[14.5px] text-ink-900 hover:bg-surface-subtle active:cursor-grabbing touch:h-11"
                  :data-test="`email-add-${type}`"
                  @click="addBlock(type)"
                  @dragstart="startDrag($event, { add: type })"
                  @dragend="endDrag"
                >
                  <svg viewBox="0 0 24 24" class="h-4 w-4 shrink-0 text-ink-muted" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="BLOCK_ICON[type]" /></svg>
                  {{ t(...BLOCK_LABEL[type]) }}
                </button>
              </div>
              <div class="flex flex-col gap-1">
                <span :class="SECTION">{{ t('In this email', 'En este email') }}</span>
                <ol class="flex flex-col" data-test="email-block-list" @dragover="aim(null, $event, null)" @drop="land">
                  <li
                    v-for="block in design.blocks"
                    :key="block.id"
                    draggable="true"
                    class="-mx-2 rounded-ctl border-t-2"
                    :class="[block.id === selectedId ? 'bg-surface-subtle' : 'hover:bg-surface-subtle', landAt === block.id ? 'border-ink-900' : 'border-transparent']"
                    @dragstart="startDrag($event, { move: block.id })"
                    @dragend="endDrag"
                    @dragover.stop="aim(block.id, $event, $event.currentTarget as Element)"
                  >
                    <!-- ui-primitives-ok: a row of the email's outline -->
                    <button type="button" class="flex h-8 w-full items-center gap-2 px-2 text-left text-[14px] touch:h-11" :aria-pressed="block.id === selectedId" :data-test="`email-block-${block.type}`" @click="selectedId = block.id">
                      <span class="shrink-0 text-ink-muted">{{ t(...BLOCK_LABEL[block.type]) }}</span>
                      <span class="truncate text-ink-900">{{ excerpt(block) }}</span>
                    </button>
                  </li>
                </ol>
                <p v-if="!design.blocks.length" :class="HINT">{{ t('Empty. Add a block above.', 'Vacío. Añade un bloque arriba.') }}</p>
              </div>
            </div>
            <AutomationsEmailTemplatesPanel v-else-if="railTab === 'templates'" :current="design" :templates="templates" :loaded="templatesLoaded" :load-error="templatesError" :can-manage="canManageEmail" @apply="applyTemplate" @remove="onRemoveTemplate" />
            <AutomationsEmailBrandPanel
              v-else
              :branding="clinicBranding"
              :own="design.theme"
              :logo-url="logoUrl"
              :can-manage="canManageEmail"
              :marketing="marketing"
              :unsubscribe="!!design.unsubscribe"
              @branding="clinicBranding = $event"
              @clear-own="clearOwnTheme"
              @unsubscribe="setDesign({ ...design, unsubscribe: $event || undefined })"
            />
          </div>
        </aside>

        <!-- middle: the email -->
        <main ref="stage" class="min-h-0 overflow-y-auto bg-surface-subtle px-4 py-6" :aria-label="t('The email', 'El email')" @dragover="aim(null, $event, null)" @drop="land">
          <div class="mx-auto mb-4 max-w-[600px]"><AutomationsEmailViewAs /></div>
          <div class="mx-auto" :style="{ width: `${frameWidth * scale}px`, height: `${frameHeight * scale}px` }">
            <iframe
              ref="frame"
              :srcdoc="initialHtml"
              sandbox="allow-same-origin"
              class="block origin-top-left rounded-card border-0 bg-surface"
              :style="{ width: `${frameWidth}px`, height: `${frameHeight}px`, transform: `scale(${scale})` }"
              :title="t('Email preview', 'Vista previa del email')"
              data-test="email-builder-canvas"
              @load="onLoad"
            />
          </div>
        </main>

        <!-- right: the selected block -->
        <aside class="min-h-0 overflow-y-auto border-l border-line px-5 py-5 xl:px-6">
          <AutomationsEmailBlockSettings
            v-if="selected"
            :key="selected.id"
            :block="selected"
            :variables="fields"
            :has-logo="!!logoUrl"
            :marketing="marketing"
            :form-title="formTitle"
            @update="updateBlock(selected.id, $event)"
          >
            <template #menu>
              <UiMenu :label="t('More for this block', 'Más de este bloque')" cy="email-block-menu">
                <UiMenuItem :disabled="selectedIndex === 0" @select="move(selected.id, -1)">{{ t('Move up', 'Subir') }}</UiMenuItem>
                <UiMenuItem :disabled="selectedIndex === design.blocks.length - 1" @select="move(selected.id, 1)">{{ t('Move down', 'Bajar') }}</UiMenuItem>
                <UiMenuItem data-test="email-block-duplicate" @select="duplicate(selected.id)">{{ t('Duplicate', 'Duplicar') }}</UiMenuItem>
                <UiMenuItem danger data-test="email-block-remove" @select="remove(selected.id)">{{ t('Remove', 'Quitar') }}</UiMenuItem>
              </UiMenu>
            </template>
          </AutomationsEmailBlockSettings>
          <p v-else :class="HINT">{{ t('Click a part of the email to change it.', 'Pulsa una parte del email para cambiarla.') }}</p>
        </aside>
      </div>

      <AutomationsSendTestDialog v-if="sendTestOpen" @close="sendTestOpen = false" />
      <UiModal v-if="senderOpen" :title="t('Sender and replies', 'Remitente y respuestas')" @close="senderOpen = false">
        <AutomationsEmailSenderFields :config="config" @update="patchConfig" />
      </UiModal>
      <AutomationsEmailSaveTemplateDialog
        v-if="saveOpen"
        :suggested-name="b.draft.value.rule.name"
        :templates="templates"
        :busy="savingTemplate"
        :error="saveError"
        @save="onSaveTemplate"
        @cancel="saveOpen = false"
      />
    </div>
  </Teleport>
</template>
