import type { Ref } from 'vue'

// The head of a list that folds as WhatsApp's does: not in one piece, but each
// block in its turn, from the one nearest the list upwards -- in the Inbox the
// views, then the search, then the Conversations | Team tabs -- and back in
// the opposite order on the way up.
//
// The head sits inside the scroller, `position: sticky` at its top and
// opaque. Scrolling cuts it from below by as much as has been scrolled
// (clip-path), so the rows come out from under it at the pace of the finger
// and nothing in the page is laid out again. Each block marked `data-fold`
// fades while its own stretch goes by; `data-fold="shrink"` (the search) loses
// its height instead, its words first.
//
// Let go halfway through a block and it finishes closing, or opening again.
//
// Anything that opens out of the head has to be teleported: clip-path cuts
// what is drawn outside the head too, `fixed` or not.
const SNAP_AFTER_MS = 130
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Where the fold rests: the scroll positions at which a block has just gone, from 0. */
export function foldStops(heightsFromTheList: number[]): number[] {
  const stops = [0]
  for (const h of heightsFromTheList) stops.push(stops[stops.length - 1]! + h)
  return stops
}

/** The resting place for a list left at `y`, or null when it may stay there. */
export function foldSnap(y: number, stops: number[], maxY: number): number | null {
  const last = stops[stops.length - 1]!
  // Past the head, or at the very end of a short list: moving it would hide
  // the last row from somebody who has just scrolled to it.
  if (y <= 0 || y >= last || y >= maxY - 1) return null
  const to = stops.reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a))
  if (to > maxY || Math.abs(to - y) < 1) return null
  return to
}

export function useFoldingHead(scroller: Ref<HTMLElement | null | undefined>, head: Ref<HTMLElement | null | undefined>) {
  /** The head is folded whole: the bar above it draws its line. */
  const folded = ref(false)
  let blocks: { el: HTMLElement; h: number; shrink: boolean }[] = []
  let height = 0
  let touching = false
  let snapTimer: ReturnType<typeof setTimeout> | undefined
  let observer: ResizeObserver | null = null

  // Read when the head changes, not on every frame of a scroll.
  function measure() {
    const el = head.value
    if (!el) return
    height = el.offsetHeight
    blocks = [...el.querySelectorAll<HTMLElement>('[data-fold]')].reverse().map((b) => ({ el: b, h: b.offsetHeight, shrink: b.dataset.fold === 'shrink' }))
    paint()
  }

  function paint() {
    const el = head.value
    const box = scroller.value
    if (!el || !box) return
    const y = Math.max(0, box.scrollTop)
    el.style.clipPath = y ? `inset(0 0 ${Math.min(y, height)}px 0)` : ''
    let from = 0
    for (const b of blocks) {
      const p = b.h ? Math.min(1, Math.max(0, (y - from) / b.h)) : 0
      from += b.h
      const inner = b.el.firstElementChild as HTMLElement | null
      if (!inner) continue
      if (b.shrink) {
        inner.style.height = p ? `${(1 - p) * 100}%` : ''
        inner.style.opacity = p > 0.85 ? String((1 - p) / 0.15) : ''
        for (const c of inner.children) (c as HTMLElement).style.opacity = p ? String(Math.max(0, 1 - p * 2.2)) : ''
      } else {
        inner.style.opacity = p ? String(Math.max(0, 1 - p * 1.5)) : ''
        inner.style.transformOrigin = '50% 0'
        inner.style.transform = p ? `translateY(${-6 * p}px) scale(${1 - 0.08 * p})` : ''
      }
    }
    const now = height > 0 && y >= height - 1
    if (now !== folded.value) folded.value = now
  }

  function settle() {
    clearTimeout(snapTimer)
    if (touching) return
    snapTimer = setTimeout(() => {
      const box = scroller.value
      if (!box || touching) return
      const to = foldSnap(box.scrollTop, foldStops(blocks.map((b) => b.h)), box.scrollHeight - box.clientHeight)
      if (to !== null) box.scrollTo({ top: to, behavior: reduced() ? 'auto' : 'smooth' })
    }, SNAP_AFTER_MS)
  }
  function onScroll() {
    paint()
    settle()
  }
  function onDown() {
    touching = true
    clearTimeout(snapTimer)
  }
  function onUp(e: TouchEvent) {
    touching = e.touches.length > 0
    settle()
  }

  /** Back to the top, from however far down, in one short movement. */
  function toTop() {
    const box = scroller.value
    if (!box) return
    const near = box.clientHeight * 1.5
    if (box.scrollTop > near) box.scrollTop = near
    box.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' })
  }

  watch([scroller, head], ([box, el], _old, onCleanup) => {
    if (!box || !el) return
    box.addEventListener('scroll', onScroll, { passive: true })
    box.addEventListener('touchstart', onDown, { passive: true })
    box.addEventListener('touchend', onUp, { passive: true })
    box.addEventListener('touchcancel', onUp, { passive: true })
    observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    onCleanup(() => {
      clearTimeout(snapTimer)
      observer?.disconnect()
      box.removeEventListener('scroll', onScroll)
      box.removeEventListener('touchstart', onDown)
      box.removeEventListener('touchend', onUp)
      box.removeEventListener('touchcancel', onUp)
    })
  }, { flush: 'post', immediate: true })

  return { folded, toTop }
}
