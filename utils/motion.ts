// The app's small movements, in one place: what the shared components and the
// v-glide / v-reveal / v-magnetic directives (utils/motionDirectives.ts) use.
// The CSS half is assets/css/motion.css; DESIGN.md, Motion, says when each one
// is right.
//
// theme.css lands every CSS animation at once under reduced motion. An
// animation started from script does not go through that rule, so everything
// here asks motionAllowed() first.

export const EASE_OUT = 'cubic-bezier(.2,.8,.2,1)'

export function motionAllowed(): boolean {
  return typeof window !== 'undefined' && !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * The more often something is done, the less it should move: whoever works
 * from the keyboard gets menus and tabs at once. The attribute is set by
 * trackInput().
 */
export function fromKeyboard(): boolean {
  return document.documentElement.dataset.input === 'keyboard'
}

/** How far something follows the finger past its edge: less and less, never beyond `limit`. */
export function rubberBand(distance: number, limit: number): number {
  if (distance <= 0) return 0
  return limit * (1 - 1 / ((distance * 0.55) / limit + 1))
}

/** Degrees a dragged label leans, from its speed in px/ms: against the movement, up to `max`. */
export function velocityTilt(pxPerMs: number, max = 14): number {
  return Math.max(-max, Math.min(max, -pxPerMs * 12)) || 0
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** The transform that draws `to` where `from` is (transform-origin 0 0). */
export function flipTransform(from: Box, to: Box): string {
  return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`
}

// ---- where the last press was

const PRESS_FRESH_MS = 600
let lastPress: { x: number; y: number; at: number } | null = null

/** Once per page load, from the motion plugin of each app. */
export function trackInput() {
  const root = document.documentElement
  document.addEventListener(
    'pointerdown',
    (e) => {
      root.dataset.input = 'pointer'
      lastPress = { x: e.clientX, y: e.clientY, at: performance.now() }
    },
    { capture: true, passive: true },
  )
  document.addEventListener(
    'keydown',
    (e) => {
      // A modifier alone (the ⌘ of a ⌘-click) is not working from the keyboard.
      if (!['Meta', 'Control', 'Shift', 'Alt'].includes(e.key)) root.dataset.input = 'keyboard'
    },
    { capture: true, passive: true },
  )
}

/** Makes a dialog grow out of what was pressed to open it, instead of out of its own middle. */
export function growFromPress(panel: HTMLElement | null) {
  if (!panel || !lastPress || fromKeyboard() || performance.now() - lastPress.at > PRESS_FRESH_MS) return
  // offset*, not getBoundingClientRect: the panel is already scaled down for its entrance.
  const box = panel.offsetParent?.getBoundingClientRect()
  panel.style.transformOrigin = `${lastPress.x - (box?.left ?? 0) - panel.offsetLeft}px ${lastPress.y - (box?.top ?? 0) - panel.offsetTop}px`
}

/** `target` opens out of the place and size `from` had: one thing growing, not two swapping. */
export function expandFrom(from: Box | null | undefined, target: HTMLElement | null | undefined) {
  if (!from || !target || !motionAllowed()) return
  const to = target.getBoundingClientRect()
  if (!from.width || !from.height || !to.width || !to.height) return
  target.animate(
    [
      { transformOrigin: '0 0', transform: flipTransform(from, to) },
      { transformOrigin: '0 0', transform: 'none' },
    ],
    { duration: 260, easing: EASE_OUT },
  )
}
