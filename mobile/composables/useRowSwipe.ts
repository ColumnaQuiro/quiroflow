import type { Ref } from 'vue'

// Swiping a row of a list to the left, as in WhatsApp: the row follows the
// finger and its buttons fan out from the edge, each sliding out from under
// the next; let go past half of them and they stay; carry on to the far side
// and the last button takes over the whole width, and letting go there does it
// (archives) with the row flying off and the ones below closing up.
//
// Letting go hands the finger's own speed to a spring, which is what makes it
// feel like one movement: a fixed-length animation starts at its own speed
// whatever the finger was doing, and that change of pace is what reads as
// robotic. A row can also be caught again while it is still moving.
//
// Everything is written straight to the row's elements, once a frame and only
// as transforms: nothing is laid out again and the 400 rows are not redrawn.
//
// The markup (components/InboxListRow.vue): `data-row="<key>"` around
// `data-acts` (the buttons, each as wide as the row and parked past its right
// edge, its icon and label in a `data-act-label`) and `data-face` (what slides).
const EASE = 'cubic-bezier(.22,1,.36,1)'
const SLOP_PX = 8
/** Faster than this, a short flick counts as a whole one (px/ms). */
const FLICK = 0.4
/** How stiff the spring is (1/s): there in about a third of a second. */
const SPRING = 17
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** A spring that never swings back by itself, `dt` seconds on (px and px/s). */
export function springStep(x: number, v: number, target: number, dt: number, w = SPRING): { x: number; v: number } {
  const from = x - target
  const c = v + w * from
  const e = Math.exp(-w * dt)
  return { x: target + (from + c * dt) * e, v: (v - c * w * dt) * e }
}

/** The finger's speed as it lifts (px/ms); none if it had stopped first. */
export function releaseVelocity(pts: [x: number, t: number][], now: number): number {
  const last = pts[pts.length - 1]
  if (!last || now - last[1] > 60) return 0
  const first = pts.find((p) => last[1] - p[1] <= 90)!
  return last[1] > first[1] ? (last[0] - first[0]) / (last[1] - first[1]) : 0
}

/** Where each button's left edge is, from the row's right edge, with `shown`
 *  px open and the last one `full` (0-1) of the way to taking them all. */
export function actionOffsets(shown: number, count: number, full: number): number[] {
  return Array.from({ length: count }, (_, i) => {
    const own = (shown * (count - i)) / count
    return i === count - 1 ? own + (shown - own) * full : own
  })
}

/** How far across the finger has to go for the full swipe. */
export function fullSwipeAt(rowWidth: number, openWidth: number): number {
  return Math.max(openWidth + 40, rowWidth * 0.72)
}

/** What letting go does: the whole swipe, leaving the buttons open, or closing. */
export function swipeOutcome(o: { x: number; velocity: number; openWidth: number; full: boolean }): 'full' | 'open' | 'close' {
  if (o.full) return 'full'
  if (o.velocity > FLICK) return 'close'
  return o.velocity < -FLICK || o.x < -o.openWidth / 2 ? 'open' : 'close'
}

interface Row {
  row: HTMLElement
  face: HTMLElement
  acts: HTMLElement
  buttons: { el: HTMLElement; label: HTMLElement | null }[]
  /** Where it is, how fast it goes (px/s) and where the spring takes it. */
  x: number
  v: number
  to: number
  /** The finger has it: `x` is the finger's, not the spring's. */
  held: boolean
  /** The last button taking over, 0 to 1, on a spring of its own. */
  f: number
  fv: number
  full: boolean
  frame: number
  at: number
}

export function useRowSwipe(list: Ref<HTMLElement | null | undefined>, opts: { openWidth: number; enabled: () => boolean; onFull: (key: string) => void }) {
  let open: Row | null = null
  let drag: { p: Row; x0: number; y0: number; base: number; live: boolean; grab: number; width: number; pts: [number, number][] } | null = null
  // The tap that ends a swipe, or closes an open row, opens nothing.
  let swallow = false
  // Kept per row, so one caught while it still moves goes on from there.
  const rows = new WeakMap<HTMLElement, Row>()

  function rowOf(row: HTMLElement): Row | null {
    const known = rows.get(row)
    if (known) return known
    const face = row.querySelector<HTMLElement>('[data-face]')
    const acts = row.querySelector<HTMLElement>('[data-acts]')
    if (!face || !acts) return null
    const buttons = [...acts.children].map((b) => ({ el: b as HTMLElement, label: b.querySelector<HTMLElement>('[data-act-label]') }))
    const p: Row = { row, face, acts, buttons, x: 0, v: 0, to: 0, held: false, f: 0, fv: 0, full: false, frame: 0, at: 0 }
    rows.set(row, p)
    return p
  }
  function paint(p: Row) {
    const shown = Math.max(0, -p.x)
    const slot = opts.openWidth / p.buttons.length
    // Wider than they need, the labels stay in the middle; the one taking
    // over keeps its own at its leading edge.
    const spare = Math.max(0, (shown - opts.openWidth) / p.buttons.length / 2)
    p.face.style.transform = shown ? `translate3d(${-shown}px,0,0)` : ''
    // Hidden once closed, so nothing of the buttons shows under a row and
    // they cannot be reached by a screen reader either.
    p.acts.style.visibility = shown ? 'visible' : 'hidden'
    actionOffsets(shown, p.buttons.length, p.f).forEach((left, i) => {
      const { el, label } = p.buttons[i]!
      // The first goes a pixel under the row, so no hairline shows between.
      el.style.transform = `translate3d(${-left - (i ? 0 : 1)}px,0,0)`
      if (!label) return
      label.style.width = `${slot}px`
      const by = spare * (i === p.buttons.length - 1 ? 1 - p.f : 1)
      label.style.transform = by ? `translate3d(${by}px,0,0)` : ''
    })
  }
  function tick(p: Row, now: number) {
    p.frame = 0
    const dt = Math.min(0.064, Math.max(0, (now - p.at) / 1000))
    p.at = now
    if (!p.held) {
      const s = springStep(p.x, p.v, p.to, dt)
      // Never past closed: there is nothing on that side.
      const there = s.x >= 0 && p.to === 0 ? true : Math.abs(s.x - p.to) < 0.3 && Math.abs(s.v) < 10
      p.x = there ? p.to : s.x
      p.v = there ? 0 : s.v
    }
    const goal = p.full ? 1 : 0
    const s = springStep(p.f, p.fv, goal, dt, 24)
    const there = Math.abs(s.x - goal) < 0.002 && Math.abs(s.v) < 0.05
    p.f = there ? goal : s.x
    p.fv = there ? 0 : s.v
    paint(p)
    if (!there || (!p.held && p.x !== p.to)) run(p)
  }
  function run(p: Row) {
    if (!p.frame) p.frame = requestAnimationFrame((now) => tick(p, now))
  }
  function wake(p: Row) {
    if (p.frame) return
    p.at = performance.now()
    run(p)
  }
  function settle(p: Row, to: number, velocity = p.v) {
    p.held = false
    p.to = to
    p.v = velocity
    if (reduced()) {
      p.x = to
      p.v = 0
    }
    wake(p)
  }
  function setFull(p: Row, on: boolean) {
    if (p.full === on) return
    p.full = on
    if (reduced()) p.f = on ? 1 : 0
    if (on) navigator.vibrate?.(8)
    wake(p)
  }
  function close() {
    if (open) settle(open, 0)
    open = null
  }

  function onStart(e: TouchEvent) {
    drag = null
    swallow = false
    const target = e.target as HTMLElement
    const row = target.closest<HTMLElement>('[data-row]')
    if (open && open.row !== row) {
      close()
      swallow = true
      return
    }
    if (!row || e.touches.length !== 1 || !opts.enabled() || !target.closest('[data-face]')) return
    const p = rowOf(row)
    if (!p) return
    const touch = e.touches[0]!
    drag = { p, x0: touch.clientX, y0: touch.clientY, base: p.x, live: false, grab: 0, width: row.offsetWidth, pts: [[touch.clientX, performance.now()]] }
  }
  function onMove(e: TouchEvent) {
    const d = drag
    const touch = e.touches[0]
    if (!d || !touch) return
    const dx = touch.clientX - d.x0
    const dy = touch.clientY - d.y0
    if (!d.live) {
      if (Math.abs(dy) > SLOP_PX && Math.abs(dy) > Math.abs(dx)) {
        drag = null
        return
      }
      if (Math.abs(dx) < SLOP_PX) return
      // From where it is now: it may still be moving.
      d.base = d.p.x
      // Closed already, and nothing on the other side to show.
      if (dx > 0 && !d.base) {
        drag = null
        return
      }
      d.live = true
      d.grab = dx < 0 ? -SLOP_PX : SLOP_PX
      d.p.held = true
      d.p.v = 0
      // Not pressed any more: it is being moved.
      d.p.face.dataset.swiping = ''
    }
    if (!opts.enabled()) return onCancel()
    // Sideways now: the list must not scroll under the same finger.
    if (e.cancelable) e.preventDefault()
    d.p.x = Math.max(-d.width, Math.min(0, d.base + dx - d.grab))
    wake(d.p)
    setFull(d.p, d.p.x < -fullSwipeAt(d.width, opts.openWidth))
    d.pts.push([touch.clientX, performance.now()])
    if (d.pts.length > 12) d.pts.shift()
  }
  function onEnd() {
    const d = drag
    drag = null
    if (!d) return
    if (!d.live) {
      // A tap on an open row closes it.
      if (open) {
        close()
        swallow = true
      }
      return
    }
    swallow = true
    delete d.p.face.dataset.swiping
    const velocity = releaseVelocity(d.pts, performance.now())
    const outcome = swipeOutcome({ x: d.p.x, velocity, openWidth: opts.openWidth, full: d.p.full })
    if (outcome === 'full') {
      void fly(d.p, velocity * 1000)
      return
    }
    settle(d.p, outcome === 'open' ? -opts.openWidth : 0, velocity * 1000)
    open = outcome === 'open' ? d.p : null
  }
  // The system took the touch (a scroll, Android's back gesture): as it was.
  function onCancel() {
    const d = drag
    drag = null
    if (!d?.live) return
    delete d.p.face.dataset.swiping
    setFull(d.p, false)
    settle(d.p, open === d.p ? -opts.openWidth : 0, 0)
  }
  function onClick(e: MouseEvent) {
    if (!swallow) return
    swallow = false
    if (!(e.target as HTMLElement).closest('[data-face]')) return
    e.stopPropagation()
    e.preventDefault()
  }

  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
  async function fly(p: Row, velocity = 0) {
    open = null
    const key = p.row.dataset.row!
    if (!reduced()) {
      setFull(p, true)
      p.row.style.height = `${p.row.offsetHeight}px`
      settle(p, -p.row.offsetWidth, Math.min(0, velocity))
      await wait(200)
      p.row.style.transition = `height 260ms ${EASE}`
      p.row.style.height = '0px'
      await wait(260)
    }
    opts.onFull(key)
    await nextTick()
    // Still in the list (it could not be archived, or the view keeps it).
    if (p.row.isConnected) reset(p)
  }
  function reset(p: Row) {
    Object.assign(p, { x: 0, v: 0, to: 0, held: false, f: 0, fv: 0, full: false })
    paint(p)
    p.row.style.transition = ''
    p.row.style.height = ''
  }
  /** The same way out, from the row's own button. */
  function flyAway(key: string) {
    const row = [...(list.value?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].find((r) => r.dataset.row === key)
    const p = row && rowOf(row)
    if (p) void fly(p)
    else opts.onFull(key)
  }

  watch(list, (el, _old, onCleanup) => {
    if (!el) return
    el.addEventListener('touchstart', onStart, { passive: true })
    // Not passive: see preventDefault above.
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onCancel)
    el.addEventListener('click', onClick, true)
    onCleanup(() => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
      el.removeEventListener('click', onClick, true)
    })
  }, { flush: 'post', immediate: true })

  return { close, flyAway }
}
