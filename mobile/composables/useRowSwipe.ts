import type { Ref } from 'vue'

// Swiping a row of a list to the left, as in WhatsApp: the row follows the
// finger and its buttons open out behind it; let go past half of them and they
// stay; carry on to the far side and the last button takes over the whole
// width, and letting go there does it (archives) with the row flying off and
// the ones below closing up.
//
// Everything is written straight to the row's elements. It used to go through
// a ref in the Inbox's own template, so each touchmove drew 400 rows again,
// which is what made the swipe feel heavy.
//
// The markup (components/InboxListRow.vue): `data-row="<key>"` around
// `data-acts` (the buttons, 0 wide until swiped; the last one marked
// `data-act-full`) and `data-face` (what slides).
const EASE = 'cubic-bezier(.22,1,.36,1)'
const SLOP_PX = 8
/** Faster than this, a short flick counts as a whole one (px/ms). */
const FLICK = 0.4
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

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

interface Parts { row: HTMLElement; face: HTMLElement; acts: HTMLElement; last: HTMLElement | null; full: boolean }

export function useRowSwipe(list: Ref<HTMLElement | null | undefined>, opts: { openWidth: number; enabled: () => boolean; onFull: (key: string) => void }) {
  let open: Parts | null = null
  let drag: { p: Parts; x0: number; y0: number; base: number; x: number; live: boolean; grab: number; width: number; pts: [number, number][] } | null = null
  // The tap that ends a swipe, or closes an open row, opens nothing.
  let swallow = false

  function partsOf(row: HTMLElement): Parts | null {
    const face = row.querySelector<HTMLElement>('[data-face]')
    const acts = row.querySelector<HTMLElement>('[data-acts]')
    return face && acts ? { row, face, acts, last: acts.querySelector<HTMLElement>('[data-act-full]'), full: false } : null
  }
  function place(p: Parts, x: number, ms: number) {
    const time = ms && !reduced() ? `${ms}ms ${EASE}` : '0ms'
    p.face.style.transition = `transform ${time}`
    // Hidden once closed, so nothing of the buttons shows under a row and
    // they cannot be reached by a screen reader either.
    p.acts.style.transition = `width ${time}, visibility 0s ${x || !ms || reduced() ? '0ms' : `${ms}ms`}`
    p.face.style.transform = x ? `translate3d(${x}px,0,0)` : ''
    p.acts.style.width = `${Math.max(0, -x)}px`
    p.acts.style.visibility = x ? 'visible' : 'hidden'
  }
  function setFull(p: Parts, on: boolean) {
    if (p.full === on) return
    p.full = on
    for (const b of p.acts.children) {
      const el = b as HTMLElement
      el.style.transition = reduced() ? 'none' : `flex-grow 220ms ${EASE}`
      el.style.flexGrow = on && el !== p.last ? '0.0001' : '1'
    }
    if (on) navigator.vibrate?.(8)
  }
  function close(ms = 300) {
    if (open) place(open, 0, ms)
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
    const p = open ?? partsOf(row)
    if (!p) return
    const touch = e.touches[0]!
    const base = open ? -opts.openWidth : 0
    drag = { p, x0: touch.clientX, y0: touch.clientY, base, x: base, live: false, grab: 0, width: row.offsetWidth, pts: [[touch.clientX, performance.now()]] }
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
      // Closed already, and nothing on the other side to show.
      if (dx > 0 && !d.base) {
        drag = null
        return
      }
      d.live = true
      d.grab = dx < 0 ? -SLOP_PX : SLOP_PX
    }
    if (!opts.enabled()) return onCancel()
    // Sideways now: the list must not scroll under the same finger.
    if (e.cancelable) e.preventDefault()
    d.x = Math.max(-d.width, Math.min(0, d.base + dx - d.grab))
    place(d.p, d.x, 0)
    setFull(d.p, d.x < -fullSwipeAt(d.width, opts.openWidth))
    d.pts.push([touch.clientX, performance.now()])
    if (d.pts.length > 5) d.pts.shift()
  }
  function onEnd() {
    const d = drag
    drag = null
    if (!d) return
    if (!d.live) {
      // A tap on an open row closes it.
      if (open && d.base) {
        close()
        swallow = true
      }
      return
    }
    swallow = true
    const [a, b] = [d.pts[0]!, d.pts[d.pts.length - 1]!]
    const outcome = swipeOutcome({ x: d.x, velocity: (b[0] - a[0]) / Math.max(1, b[1] - a[1]), openWidth: opts.openWidth, full: d.p.full })
    if (outcome === 'full') {
      void fly(d.p)
      return
    }
    place(d.p, outcome === 'open' ? -opts.openWidth : 0, 340)
    open = outcome === 'open' ? d.p : null
  }
  // The system took the touch (a scroll, Android's back gesture): as it was.
  function onCancel() {
    const d = drag
    drag = null
    if (!d?.live) return
    setFull(d.p, false)
    place(d.p, d.base, 260)
  }
  function onClick(e: MouseEvent) {
    if (!swallow) return
    swallow = false
    if (!(e.target as HTMLElement).closest('[data-face]')) return
    e.stopPropagation()
    e.preventDefault()
  }

  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
  async function fly(p: Parts) {
    open = null
    const key = p.row.dataset.row!
    if (!reduced()) {
      setFull(p, true)
      p.row.style.height = `${p.row.offsetHeight}px`
      place(p, -p.row.offsetWidth, 260)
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
  function reset(p: Parts) {
    place(p, 0, 0)
    setFull(p, false)
    p.row.style.transition = ''
    p.row.style.height = ''
  }
  /** The same way out, from the row's own button. */
  function flyAway(key: string) {
    const row = [...(list.value?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].find((r) => r.dataset.row === key)
    const p = row && partsOf(row)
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
