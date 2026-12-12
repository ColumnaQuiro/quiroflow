<script setup lang="ts">
// The Pizarra itself: full screen, drawing over a template or a posture photo
// while the practitioner explains something to the patient. Approved canvas
// "Pizarra en consulta" (8g11QjVD…), screen 2.
//
// One <canvas> fills the screen. What is drawn is a list of marks in the
// board's own units (the template's width × height), so undo is popping a
// mark, zoom never blurs a line, and the export is the same marks painted at
// twice the board's size. Finished marks are kept painted on an offscreen
// "ink" canvas (the eraser cuts through ink only, never the template); the
// mark being drawn is painted over a copy of it each frame.
//
// Fingers and pens: one pointer draws, two pan and zoom (as the canvas says,
// "Con dos dedos: mover y ampliar"). Once an Apple Pencil or other stylus has
// touched the board, a single finger no longer draws, so a palm resting on an
// iPad does not scribble. On a computer the wheel pans and ctrl/⌘ + wheel (or
// a trackpad pinch) zooms. Used by the web app and, through root components/,
// the staff app, so nothing here may assume a mouse.

type Pt = { x: number; y: number }
type Tool = 'pen' | 'marker' | 'arrow' | 'text' | 'eraser'
type Mark =
  | { kind: 'line'; tool: 'pen' | 'marker' | 'eraser'; color: string; width: number; points: Pt[] }
  | { kind: 'arrow'; color: string; width: number; from: Pt; to: Pt }
  | { kind: 'text'; color: string; size: number; at: Pt; text: string }
  | { kind: 'clear' }

const props = defineProps<{
  title: string
  background: { src: string; width: number; height: number }
}>()
const emit = defineEmits<{ done: []; close: [] }>()
const t = useT()

/** The export is painted at this multiple of the board's size. */
const EXPORT_SCALE = 2
const W = props.background.width
const H = props.background.height
// Widths are set against the board, not the screen, so a template 600 wide and
// a photo 1200 wide get lines of the same weight relative to the picture.
const unit = Math.max(W, H) / 1000

const COLORS = [
  { value: '#15171E', label: ['Black', 'Negro'] as const },
  { value: '#E5486F', label: ['Red', 'Rojo'] as const },
  { value: '#2563EB', label: ['Blue', 'Azul'] as const },
  { value: '#16A34A', label: ['Green', 'Verde'] as const },
]
const tool = ref<Tool>('pen')
const color = ref(COLORS[1].value)
const thick = ref(true)

const marks = ref<Mark[]>([])
const undone = ref<Mark[]>([])
// Anything drawn since the last "Borrar todo".
const hasInk = computed(() => marks.value.length > 0 && marks.value[marks.value.length - 1].kind !== 'clear')

const host = ref<HTMLDivElement>()
const canvas = ref<HTMLCanvasElement>()
let ctx: CanvasRenderingContext2D | null = null
let dpr = 1
let cssW = 0
let cssH = 0

const ink = document.createElement('canvas')
ink.width = W * EXPORT_SCALE
ink.height = H * EXPORT_SCALE
const inkCtx = ink.getContext('2d')!
inkCtx.setTransform(EXPORT_SCALE, 0, 0, EXPORT_SCALE, 0, 0)
const work = document.createElement('canvas')
work.width = ink.width
work.height = ink.height
const workCtx = work.getContext('2d')!

const backgroundImage = new Image()
const backgroundReady = ref(false)
backgroundImage.onload = () => {
  backgroundReady.value = true
  scheduleRender()
}
backgroundImage.src = props.background.src

// The board on screen: screen = board × s + offset.
const view = reactive({ s: 1, ox: 0, oy: 0, fit: 1 })
const zoomed = computed(() => Math.abs(view.s - view.fit) > 0.01 || Math.abs(view.ox - fitOrigin.x) > 1 || Math.abs(view.oy - fitOrigin.y) > 1)
const fitOrigin = reactive({ x: 0, y: 0 })

function fitView() {
  const pad = cssW < 640 ? 12 : 32
  // Room under the top bar and above the floating toolbar, which takes two
  // rows on a phone.
  const top = 8
  const bottom = cssW < 640 ? 132 : 88
  const s = Math.min((cssW - pad * 2) / W, (cssH - top - bottom) / H)
  view.fit = s
  view.s = s
  view.ox = (cssW - W * s) / 2
  view.oy = top + (cssH - top - bottom - H * s) / 2
  fitOrigin.x = view.ox
  fitOrigin.y = view.oy
}

function lineWidth(m: { tool: string; width: number }) {
  if (m.tool === 'marker') return m.width * 3.2
  if (m.tool === 'eraser') return m.width * 5
  return m.width
}

function paint(c: CanvasRenderingContext2D, m: Mark) {
  c.save()
  if (m.kind === 'clear') {
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, c.canvas.width, c.canvas.height)
  } else if (m.kind === 'line') {
    c.globalCompositeOperation = m.tool === 'eraser' ? 'destination-out' : 'source-over'
    c.globalAlpha = m.tool === 'marker' ? 0.35 : 1
    c.strokeStyle = m.color
    c.fillStyle = m.color
    c.lineWidth = lineWidth(m)
    c.lineCap = 'round'
    c.lineJoin = 'round'
    const pts = m.points
    if (pts.length === 1) {
      c.beginPath()
      c.arc(pts[0].x, pts[0].y, c.lineWidth / 2, 0, Math.PI * 2)
      c.fill()
    } else {
      // Through the midpoints, with the points as control points: smooth, and
      // it still ends where the finger lifted.
      c.beginPath()
      c.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2
        const my = (pts[i].y + pts[i + 1].y) / 2
        c.quadraticCurveTo(pts[i].x, pts[i].y, mx, my)
      }
      const end = pts[pts.length - 1]
      c.lineTo(end.x, end.y)
      c.stroke()
    }
  } else if (m.kind === 'arrow') {
    c.strokeStyle = m.color
    c.lineWidth = m.width
    c.lineCap = 'round'
    c.lineJoin = 'round'
    const angle = Math.atan2(m.to.y - m.from.y, m.to.x - m.from.x)
    const head = Math.max(m.width * 4, 14 * unit)
    c.beginPath()
    c.moveTo(m.from.x, m.from.y)
    c.lineTo(m.to.x, m.to.y)
    c.moveTo(m.to.x - head * Math.cos(angle - Math.PI / 7), m.to.y - head * Math.sin(angle - Math.PI / 7))
    c.lineTo(m.to.x, m.to.y)
    c.lineTo(m.to.x - head * Math.cos(angle + Math.PI / 7), m.to.y - head * Math.sin(angle + Math.PI / 7))
    c.stroke()
  } else {
    c.fillStyle = m.color
    c.font = `600 ${m.size}px Inter, system-ui, sans-serif`
    c.textBaseline = 'middle'
    c.fillText(m.text, m.at.x, m.at.y)
  }
  c.restore()
}

function rebuildInk() {
  inkCtx.save()
  inkCtx.setTransform(1, 0, 0, 1, 0, 0)
  inkCtx.clearRect(0, 0, ink.width, ink.height)
  inkCtx.restore()
  for (const m of marks.value) paint(inkCtx, m)
}

let live: Mark | null = null
let frame = 0
function scheduleRender() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    render()
  })
}

function render() {
  if (!ctx) return
  let layer: HTMLCanvasElement = ink
  if (live) {
    workCtx.setTransform(1, 0, 0, 1, 0, 0)
    workCtx.clearRect(0, 0, work.width, work.height)
    workCtx.drawImage(ink, 0, 0)
    workCtx.setTransform(EXPORT_SCALE, 0, 0, EXPORT_SCALE, 0, 0)
    paint(workCtx, live)
    layer = work
  }
  // The space around the board is the host's own background (bg-surface-subtle),
  // so it follows the light or dark theme; only the board itself is paper-white.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)
  ctx.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.ox, dpr * view.oy)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  if (backgroundReady.value) ctx.drawImage(backgroundImage, 0, 0, W, H)
  ctx.drawImage(layer, 0, 0, W, H)
  ctx.lineWidth = 1 / view.s
  ctx.strokeStyle = '#E6E7EC'
  ctx.strokeRect(0, 0, W, H)
}

function resize() {
  const el = host.value
  const c = canvas.value
  if (!el || !c) return
  const w = el.clientWidth
  const h = el.clientHeight
  if (!w || !h || (w === cssW && h === cssH)) return
  cssW = w
  cssH = h
  dpr = Math.min(window.devicePixelRatio || 1, 2)
  c.width = Math.round(w * dpr)
  c.height = Math.round(h * dpr)
  ctx = c.getContext('2d')
  // A rotated tablet or a resized window starts from the whole board again.
  fitView()
  render()
}

function commit(m: Mark) {
  marks.value.push(m)
  undone.value = []
  paint(inkCtx, m)
  scheduleRender()
}

function undo() {
  const m = marks.value.pop()
  if (!m) return
  undone.value.push(m)
  rebuildInk()
  scheduleRender()
}
function redo() {
  const m = undone.value.pop()
  if (!m) return
  marks.value.push(m)
  paint(inkCtx, m)
  scheduleRender()
}
function clearAll() {
  if (!hasInk.value) return
  // A mark of its own, so "Deshacer" brings the drawing back.
  commit({ kind: 'clear' })
}
function resetView() {
  fitView()
  scheduleRender()
}

// --- input ---------------------------------------------------------------

const pointers = new Map<number, { x: number; y: number; type: string }>()
let gesture: { dist: number; mid: Pt; s: number; ox: number; oy: number } | null = null
// After a two-finger gesture, the finger still down must not start a line.
let waitForAllUp = false
let penSeen = false

function local(e: { clientX: number; clientY: number }): Pt {
  const r = canvas.value!.getBoundingClientRect()
  return { x: e.clientX - r.left, y: e.clientY - r.top }
}
function toBoard(p: Pt): Pt {
  return { x: (p.x - view.ox) / view.s, y: (p.y - view.oy) / view.s }
}
function strokeWidth() {
  return (thick.value ? 7 : 3.5) * unit
}
function clampScale(s: number) {
  return Math.min(view.fit * 6, Math.max(view.fit * 0.5, s))
}

function onPointerDown(e: PointerEvent) {
  if (textEntry.value) commitText()
  if (e.pointerType === 'mouse' && e.button !== 0) return
  if (e.pointerType === 'pen') penSeen = true
  // Throws for a pointer the browser already considers gone (a very quick
  // tap); losing capture is harmless, losing the pointer is not.
  try {
    canvas.value!.setPointerCapture(e.pointerId)
  } catch {
    // keep going without capture
  }
  const p = local(e)
  pointers.set(e.pointerId, { ...p, type: e.pointerType })

  const touches = [...pointers.values()].filter((v) => v.type === 'touch')
  if (touches.length >= 2) {
    // Two fingers: whatever the first one started is not a stroke after all.
    live = null
    const [a, b] = touches
    gesture = {
      dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      s: view.s,
      ox: view.ox,
      oy: view.oy,
    }
    scheduleRender()
    return
  }
  if (pointers.size > 1 || waitForAllUp) return
  // With a stylus in play, fingers only move the board.
  if (penSeen && e.pointerType === 'touch') return

  const b = toBoard(p)
  if (tool.value === 'text') {
    // Without this the mousedown that follows moves focus back off the new
    // input, its blur commits it empty, and the text box never shows.
    e.preventDefault()
    openText(b, p)
    return
  }
  if (tool.value === 'arrow') live = { kind: 'arrow', color: color.value, width: strokeWidth(), from: b, to: b }
  else live = { kind: 'line', tool: tool.value, color: color.value, width: strokeWidth(), points: [b] }
  scheduleRender()
}

function onPointerMove(e: PointerEvent) {
  const known = pointers.get(e.pointerId)
  if (!known) return
  const p = local(e)
  pointers.set(e.pointerId, { ...p, type: known.type })

  if (gesture) {
    const touches = [...pointers.values()].filter((v) => v.type === 'touch')
    if (touches.length < 2) return
    const [a, b] = touches
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const s = clampScale(gesture.s * (dist / gesture.dist))
    // The board point that was under the fingers' midpoint stays under it.
    const bx = (gesture.mid.x - gesture.ox) / gesture.s
    const by = (gesture.mid.y - gesture.oy) / gesture.s
    view.s = s
    view.ox = mid.x - bx * s
    view.oy = mid.y - by * s
    scheduleRender()
    return
  }
  if (!live) return
  if (live.kind === 'arrow') live.to = toBoard(p)
  else if (live.kind === 'line') {
    // Coalesced events give a pen its full resolution on an iPad.
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    const samples = events.length ? events.map((ev) => toBoard(local(ev))) : [toBoard(p)]
    for (const q of samples) {
      const prev = live.points[live.points.length - 1]
      if (Math.hypot(q.x - prev.x, q.y - prev.y) >= 0.6 * unit) live.points.push(q)
    }
  }
  scheduleRender()
}

function onPointerUp(e: PointerEvent) {
  if (!pointers.has(e.pointerId)) return
  pointers.delete(e.pointerId)
  if (gesture) {
    if ([...pointers.values()].filter((v) => v.type === 'touch').length < 2) {
      gesture = null
      waitForAllUp = pointers.size > 0
    }
    return
  }
  if (pointers.size === 0) waitForAllUp = false
  if (live && pointers.size === 0) {
    const done = live
    live = null
    // An arrow tapped rather than dragged is nothing.
    if (done.kind === 'arrow' && Math.hypot(done.to.x - done.from.x, done.to.y - done.from.y) < 6 * unit) {
      scheduleRender()
      return
    }
    commit(done)
  }
}

function onWheel(e: WheelEvent) {
  e.preventDefault()
  const p = local(e)
  if (e.ctrlKey || e.metaKey) {
    const board = toBoard(p)
    const s = clampScale(view.s * Math.exp(-e.deltaY * 0.01))
    view.s = s
    view.ox = p.x - board.x * s
    view.oy = p.y - board.y * s
  } else {
    view.ox -= e.deltaX
    view.oy -= e.deltaY
  }
  scheduleRender()
}

// --- text ------------------------------------------------------------------

const textEntry = ref<{ board: Pt; screen: Pt; value: string } | null>(null)
const textInput = ref<HTMLInputElement>()
const textSize = computed(() => (thick.value ? 40 : 28) * unit)

function openText(board: Pt, screen: Pt) {
  textEntry.value = { board, screen, value: '' }
  nextTick(() => textInput.value?.focus())
}
function commitText() {
  const entry = textEntry.value
  textEntry.value = null
  if (!entry || !entry.value.trim()) return
  commit({ kind: 'text', color: color.value, size: textSize.value, at: entry.board, text: entry.value.trim() })
}

function pickColor(value: string) {
  color.value = value
  // A colour is for drawing: picking one with the eraser in hand means "draw".
  if (tool.value === 'eraser') tool.value = 'pen'
}

// --- lifecycle and export ---------------------------------------------------

let observer: ResizeObserver | null = null
let previousOverflow = ''
onMounted(() => {
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  observer = new ResizeObserver(resize)
  if (host.value) observer.observe(host.value)
  resize()
  // A real listener, not @wheel: it must be allowed to preventDefault the
  // page's own zoom on a trackpad pinch.
  canvas.value?.addEventListener('wheel', onWheel, { passive: false })
})
onBeforeUnmount(() => {
  document.body.style.overflow = previousOverflow
  observer?.disconnect()
  canvas.value?.removeEventListener('wheel', onWheel)
  if (frame) cancelAnimationFrame(frame)
})

function flattened(scale: number): HTMLCanvasElement {
  const out = document.createElement('canvas')
  out.width = Math.round(W * scale)
  out.height = Math.round(H * scale)
  const c = out.getContext('2d')!
  c.fillStyle = '#ffffff'
  c.fillRect(0, 0, out.width, out.height)
  if (backgroundReady.value) c.drawImage(backgroundImage, 0, 0, out.width, out.height)
  c.drawImage(ink, 0, 0, out.width, out.height)
  return out
}

/** The drawing over its background, as the PNG that goes to Archivos. */
function exportPng(): Promise<Blob> {
  const out = flattened(EXPORT_SCALE)
  return new Promise((resolve, reject) => out.toBlob((b) => (b ? resolve(b) : reject(new Error('export failed'))), 'image/png'))
}
/** A small JPEG for the save dialog's thumbnail. */
function previewUrl(): string {
  return flattened(Math.min(1, 560 / H)).toDataURL('image/jpeg', 0.85)
}
defineExpose({ exportPng, previewUrl, hasInk })

const confirmingClose = ref(false)
function close() {
  if (hasInk.value) confirmingClose.value = true
  else emit('close')
}
function done() {
  commitText()
  emit('done')
}

const tools: { key: Tool; label: [string, string]; path: string }[] = [
  { key: 'pen', label: ['Pencil', 'Lápiz'], path: 'M4 20l4-1L19 8l-3-3L5 16z' },
  { key: 'marker', label: ['Marker', 'Rotulador'], path: 'M14 4l6 6-8 8H6v-6zM4 21h8' },
  { key: 'arrow', label: ['Arrow', 'Flecha'], path: 'M5 19L19 5M10 5h9v9' },
  { key: 'text', label: ['Text', 'Texto'], path: 'M5 6V4h14v2M12 4v16M9 20h6' },
  { key: 'eraser', label: ['Eraser', 'Borrador'], path: 'M16 4l5 5-10 10H6l-3-3zM10 20h11' },
]
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-[70] flex flex-col bg-surface pt-[env(safe-area-inset-top)]" role="dialog" aria-modal="true" :aria-label="title" data-cy="whiteboard">
      <div class="flex h-14 shrink-0 items-center gap-1 border-b border-line px-2 sm:h-16 sm:gap-2 sm:px-4">
        <button type="button" class="inline-flex h-11 w-11 items-center justify-center rounded-ctl text-ink-700 hover:bg-surface-subtle" :aria-label="t('Close', 'Cerrar')" data-cy="whiteboard-close" @click="close">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <p class="min-w-0 flex-1 truncate text-[14px] text-ink-muted sm:text-[15px]">{{ title }}</p>
        <button v-if="zoomed" type="button" class="inline-flex h-11 w-11 items-center justify-center rounded-ctl text-ink-700 hover:bg-surface-subtle" :aria-label="t('Fit to screen', 'Ajustar a la pantalla')" :title="t('Fit to screen', 'Ajustar a la pantalla')" @click="resetView">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
        </button>
        <button type="button" class="inline-flex h-11 w-11 items-center justify-center rounded-ctl text-ink-700 hover:bg-surface-subtle disabled:opacity-35" :disabled="!marks.length" :aria-label="t('Undo', 'Deshacer')" :title="t('Undo', 'Deshacer')" data-cy="whiteboard-undo" @click="undo">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 010 12h-3" /></svg>
        </button>
        <button type="button" class="inline-flex h-11 w-11 items-center justify-center rounded-ctl text-ink-700 hover:bg-surface-subtle disabled:opacity-35" :disabled="!undone.length" :aria-label="t('Redo', 'Rehacer')" :title="t('Redo', 'Rehacer')" @click="redo">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 000 12h3" /></svg>
        </button>
        <button type="button" class="hidden h-10 rounded-ctl px-3 text-[14px] text-ink-700 hover:bg-surface-subtle disabled:opacity-35 sm:inline-flex sm:items-center" :disabled="!hasInk" @click="clearAll">{{ t('Clear all', 'Borrar todo') }}</button>
        <button type="button" class="inline-flex h-10 items-center rounded-ctl border border-brand bg-brand px-4 text-[14px] text-brand-on hover:bg-brand-hover sm:px-5 sm:text-[15px]" data-cy="whiteboard-done" @click="done">{{ t('Done', 'Listo') }}</button>
      </div>

      <div ref="host" class="relative min-h-0 flex-1 overflow-hidden bg-surface-subtle">
        <canvas
          ref="canvas"
          class="absolute inset-0 h-full w-full touch-none select-none"
          :class="tool === 'text' ? 'cursor-text' : 'cursor-crosshair'"
          data-cy="whiteboard-canvas"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
          @contextmenu.prevent
        />
        <input
          v-if="textEntry"
          ref="textInput"
          v-model="textEntry.value"
          class="absolute min-w-[160px] -translate-y-1/2 rounded-ctlSm border border-line-control bg-surface/90 px-2 font-semibold outline-none focus:border-brand"
          :style="{ left: `${textEntry.screen.x}px`, top: `${textEntry.screen.y}px`, color, fontSize: `${Math.max(14, textSize * view.s)}px` }"
          :placeholder="t('Type, then press Enter', 'Escribe y pulsa Intro')"
          enterkeyhint="done"
          data-cy="whiteboard-text"
          @keydown.enter.prevent="commitText"
          @keydown.esc.prevent="textEntry = null"
          @blur="commitText"
        >

        <p class="pointer-events-none absolute bottom-[34px] left-6 hidden text-[13px] text-ink-muted lg:block">{{ t('Two fingers: move and zoom', 'Con dos dedos: mover y ampliar') }}</p>

        <div
          role="toolbar"
          :aria-label="t('Tools', 'Herramientas')"
          class="absolute bottom-[calc(12px+env(safe-area-inset-bottom))] left-1/2 flex w-max max-w-[calc(100%-16px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-[14px] border border-line bg-surface px-2 py-1.5 shadow-popover sm:bottom-6 sm:px-2.5"
        >
          <div class="flex items-center gap-0.5">
            <button
              v-for="tl in tools"
              :key="tl.key"
              type="button"
              class="inline-flex h-11 w-11 items-center justify-center rounded-[10px]"
              :class="tool === tl.key ? 'bg-surface-subtle text-ink-900' : 'text-ink-600 hover:bg-surface-subtle'"
              :aria-label="t(tl.label[0], tl.label[1])"
              :title="t(tl.label[0], tl.label[1])"
              :aria-pressed="tool === tl.key"
              :data-cy="`whiteboard-tool-${tl.key}`"
              @click="tool = tl.key"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="tl.path" /></svg>
            </button>
          </div>
          <span class="mx-1 hidden h-7 w-px bg-line sm:block" aria-hidden="true" />
          <div class="flex items-center gap-0.5">
            <button
              v-for="c in COLORS"
              :key="c.value"
              type="button"
              class="inline-flex h-11 w-11 items-center justify-center"
              :aria-label="t(c.label[0], c.label[1])"
              :title="t(c.label[0], c.label[1])"
              :aria-pressed="color === c.value"
              @click="pickColor(c.value)"
            >
              <i class="block h-5 w-5 rounded-full border border-line" :style="{ background: c.value, boxShadow: color === c.value ? '0 0 0 2px #fff, 0 0 0 3.5px #15171E' : undefined }" />
            </button>
            <span class="mx-1 h-7 w-px bg-line" aria-hidden="true" />
            <button type="button" class="inline-flex h-11 w-11 items-center justify-center rounded-[10px]" :class="!thick ? 'bg-surface-subtle' : 'hover:bg-surface-subtle'" :aria-label="t('Thin stroke', 'Trazo fino')" :title="t('Thin stroke', 'Trazo fino')" :aria-pressed="!thick" @click="thick = false">
              <i class="block h-1.5 w-1.5 rounded-full bg-ink-700" />
            </button>
            <button type="button" class="inline-flex h-11 w-11 items-center justify-center rounded-[10px]" :class="thick ? 'bg-surface-subtle' : 'hover:bg-surface-subtle'" :aria-label="t('Thick stroke', 'Trazo grueso')" :title="t('Thick stroke', 'Trazo grueso')" :aria-pressed="thick" @click="thick = true">
              <i class="block h-3 w-3 rounded-full bg-ink-700" />
            </button>
            <button type="button" class="inline-flex h-11 w-11 items-center justify-center rounded-[10px] text-ink-600 hover:bg-surface-subtle disabled:opacity-35 sm:hidden" :disabled="!hasInk" :aria-label="t('Clear all', 'Borrar todo')" @click="clearAll">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="confirmingClose" v-backdrop-close="() => { confirmingClose = false }" class="fixed inset-0 z-[80] flex items-end justify-center bg-scrim/40 p-4 sm:items-center">
      <div role="alertdialog" aria-modal="true" :aria-label="t('Discard this drawing?', '¿Descartar este dibujo?')" class="w-full max-w-[420px] rounded-card border border-line bg-surface p-6 shadow-popover">
        <h2 class="text-[18px] font-semibold text-ink-900">{{ t('Discard this drawing?', '¿Descartar este dibujo?') }}</h2>
        <p class="mt-2 text-[14px] text-ink-700">{{ t('It has not been saved anywhere.', 'No se ha guardado en ningún sitio.') }}</p>
        <div class="mt-5 flex justify-end gap-2">
          <UiBtn size="lg" variant="ghost" @click="confirmingClose = false">{{ t('Keep drawing', 'Seguir dibujando') }}</UiBtn>
          <UiBtn size="lg" variant="secondary" class="!border-danger-text !text-danger-text" data-cy="whiteboard-discard" @click="confirmingClose = false; emit('close')">{{ t('Discard', 'Descartar') }}</UiBtn>
        </div>
      </div>
    </div>
  </Teleport>
</template>
