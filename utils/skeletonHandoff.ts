import { motionAllowed, type Box } from './motion'

// A skeleton hands over to what it stood for: when it leaves, a copy of its
// grey block stays exactly where it was for 200 ms and fades over the content
// that has just been drawn there. It lives in UiSkeleton, so every loading
// screen gets it without a <Transition> of its own.
//
// Nothing is copied when the skeleton leaves because its page or its dialog
// did: there is no content under it to hand over to.

const FADE_MS = 200
const MAX_GHOSTS = 60

interface Ghost {
  box: Box
  radius: string
  dialog: Element | null
}
let pending: Ghost[] = []
let clips = new Map<Element, Box>()

export function intersectBoxes(a: Box, b: Box): Box {
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  return {
    left,
    top,
    width: Math.max(0, Math.min(a.left + a.width, b.left + b.width) - left),
    height: Math.max(0, Math.min(a.top + a.height, b.top + b.height) - top),
  }
}

/** What of the page shows through `el`: itself, cut by every ancestor that scrolls or hides. */
function visibleArea(el: Element | null): Box {
  if (!el || el === document.body) return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
  const known = clips.get(el)
  if (known) return known
  const outer = visibleArea(el.parentElement)
  const area = getComputedStyle(el).overflow === 'visible' ? outer : intersectBoxes(outer, el.getBoundingClientRect())
  clips.set(el, area)
  return area
}

/** Call before the skeleton is unmounted. `path` is where it was mounted. */
export function handOffSkeleton(el: HTMLElement | null, path: string) {
  if (!el?.isConnected || pending.length >= MAX_GHOSTS || path !== location.pathname || !motionAllowed()) return
  const box = intersectBoxes(el.getBoundingClientRect(), visibleArea(el.parentElement))
  if (!box.width || !box.height) return
  pending.push({ box, radius: getComputedStyle(el).borderRadius, dialog: el.closest('[role="dialog"]') })
  if (pending.length === 1) queueMicrotask(draw)
}

function draw() {
  const ghosts = pending.filter((g) => !g.dialog || g.dialog.isConnected)
  pending = []
  clips = new Map()
  if (!ghosts.length) return
  const layer = document.createElement('div')
  layer.setAttribute('aria-hidden', 'true')
  layer.className = 'qf-skeleton-ghosts'
  for (const { box, radius } of ghosts) {
    const ghost = document.createElement('div')
    Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, borderRadius: radius })
    layer.append(ghost)
  }
  document.body.append(layer)
  const fade = layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out', fill: 'forwards' })
  fade.onfinish = fade.oncancel = () => layer.remove()
}
