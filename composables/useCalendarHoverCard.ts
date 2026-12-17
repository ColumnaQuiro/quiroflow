import { nextTick, onScopeDispose, ref, watch, type Ref } from 'vue'

// The calendar's hover card (pages/calendar.vue, AppointmentHoverCard.vue):
// which visit it shows, where, and when it opens and closes.
//
// Hovering a block (mouse only) or moving the keyboard's cell onto it shows
// the read-only card once the pointer rests (HOVER_REST_MS). The card has no
// controls, but the pointer can travel onto it and it stays open there; a
// click on it opens the visit. On touch there is no card at all -- a tap
// opens the panel, whose header says the same things.
//
// The card waits for the pointer to come to rest on a block, the way
// PracticeHub's does: at a flat 300 ms from entering, it opened while the
// pointer was still travelling to a block, or pressing on one to drag it, and
// covered the slots around it. Once a card is up, moving to the next block
// swaps it quickly.
export const HOVER_REST_MS = 550
export const HOVER_SWAP_MS = 150
export const HOVER_HIDE_MS = 250

// The card is a fixed 300px wide (AppointmentHoverCard.vue).
export const HOVERCARD_WIDTH = 300
export const HOVERCARD_GAP = 10
// What the card is taken to measure before it has rendered.
const HOVERCARD_GUESS_HEIGHT = 380

/**
 * The card's left edge beside a block: on whichever side has room, so on a
 * block near the right edge of the screen it opens to the left instead of
 * clamping back over the block and blocking clicks on it.
 */
export function hoverCardX(rect: { left: number; right: number }, viewportWidth: number): number {
  const spaceRight = viewportWidth - rect.right
  const showRight = spaceRight >= HOVERCARD_WIDTH + HOVERCARD_GAP || spaceRight >= rect.left
  return showRight
    ? Math.min(rect.right + HOVERCARD_GAP, viewportWidth - HOVERCARD_WIDTH - HOVERCARD_GAP)
    : Math.max(HOVERCARD_GAP, rect.left - HOVERCARD_WIDTH - HOVERCARD_GAP)
}

/** The card's top: level with the block, pulled up to fit on screen. */
export function hoverCardY(anchorTop: number, cardHeight: number, viewportHeight: number): number {
  return Math.max(8, Math.min(anchorTop, viewportHeight - cardHeight - 8))
}

export interface CalendarHoverCardOptions<T> {
  /** Nothing to glance at while something else has the floor (a drag, the panel, a question about a move). */
  blocked: () => boolean
  /** A click on the card. */
  open: (row: T) => void
}

export function useCalendarHoverCard<T extends { id: string }>(options: CalendarHoverCardOptions<T>) {
  const hovered = ref(null) as Ref<T | null>
  const pos = ref({ x: 0, y: 0 })
  // The card component, for its height (template ref).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cardEl = ref<any>(null)
  let showTimer: ReturnType<typeof setTimeout> | null = null
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  let anchorRect: { top: number } | null = null
  let x = 0
  let resizeObserver: ResizeObserver | null = null

  function clearShow() {
    if (showTimer) clearTimeout(showTimer)
    showTimer = null
  }
  function clearHide() {
    if (hideTimer) clearTimeout(hideTimer)
    hideTimer = null
  }

  // The card's height isn't just unknown until first render -- it keeps
  // changing after that too (the patient's balance and packages load after
  // it opens, "Recent activity" fills in), so a single measurement after
  // mounting still clipped a card that grew taller later. A ResizeObserver
  // re-clamps every time the real height changes.
  function updateY() {
    if (!anchorRect) return
    const height = cardEl.value?.$el?.offsetHeight ?? HOVERCARD_GUESS_HEIGHT
    pos.value = { x, y: hoverCardY(anchorRect.top, height, window.innerHeight) }
  }
  watch(hovered, async (row) => {
    resizeObserver?.disconnect()
    resizeObserver = null
    if (!row || typeof ResizeObserver === 'undefined') return
    await nextTick()
    // $el is a comment node, not an element, when the card rendered nothing
    // (or failed to render), and observe() throws on that (JAVASCRIPT-NUXT-35).
    const el = cardEl.value?.$el as Node | undefined
    if (typeof Element === 'undefined' || !(el instanceof Element)) return
    resizeObserver = new ResizeObserver(updateY)
    resizeObserver.observe(el)
    updateY()
  })

  /** Show `row`'s card beside `rect` after `delay` ms. */
  function showFor(row: T, rect: DOMRect, delay: number) {
    // Only the card being kept is spared its hide; another visit's waits.
    if (hideTimer && hovered.value?.id === row.id) clearHide()
    clearShow()
    showTimer = setTimeout(() => {
      showTimer = null
      clearHide()
      hovered.value = row
      x = hoverCardX(rect, window.innerWidth)
      anchorRect = rect
      // A rough guess for the instant the card appears, before the resize
      // observer has measured anything real.
      pos.value = { x, y: hoverCardY(rect.top, HOVERCARD_GUESS_HEIGHT - 8, window.innerHeight) }
    }, delay)
  }
  function delayFor(row: T) {
    return hovered.value && hovered.value.id !== row.id ? HOVER_SWAP_MS : HOVER_REST_MS
  }
  function onBlockPointerEnter(row: T, event: PointerEvent) {
    if (event.pointerType !== 'mouse' || options.blocked() || event.buttons) return
    showFor(row, (event.currentTarget as HTMLElement).getBoundingClientRect(), delayFor(row))
  }
  /** Still moving over the block: the wait starts again. A button held down is a drag starting, not a glance. */
  function onBlockPointerMove(row: T, event: PointerEvent) {
    if (event.pointerType !== 'mouse' || options.blocked()) return
    if (event.buttons) {
      clearShow()
      return
    }
    if (hovered.value?.id === row.id) return
    showFor(row, (event.currentTarget as HTMLElement).getBoundingClientRect(), delayFor(row))
  }
  /** The pointer left a block or the card: close soon, unless it arrives on the card or comes back. */
  function cancelShow() {
    clearShow()
    clearHide()
    hideTimer = setTimeout(() => {
      hideTimer = null
      hovered.value = null
    }, HOVER_HIDE_MS)
  }
  /** The card is somewhere to read, not only to glance at: the pointer can move on to it and it stays. */
  function onCardEnter() {
    clearHide()
    clearShow()
  }
  function onCardClick() {
    if (hovered.value) options.open(hovered.value)
  }
  /** Close now. A drag keeps the pointer over the calendar the whole time, so no pointerleave ever closes it. */
  function closeNow() {
    clearShow()
    clearHide()
    hovered.value = null
  }

  onScopeDispose(() => {
    clearShow()
    clearHide()
    resizeObserver?.disconnect()
  })

  return { hovered, pos, cardEl, showFor, onBlockPointerEnter, onBlockPointerMove, cancelShow, onCardEnter, onCardClick, closeNow }
}
