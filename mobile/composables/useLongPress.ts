// A finger held on something, without getting in the way of scrolling or of a
// tap: bind `start` to touchstart, `move` to touchmove, `end` to touchend and
// touchcancel, and `menu` to contextmenu (Android reports its own long press
// that way, and so does a mouse).
const HOLD_MS = 380
const SLOP_PX = 10

export function useLongPress<T>(onHold: (item: T, el: HTMLElement) => void) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let x = 0
  let y = 0
  let held = false

  function cancel() {
    if (timer) clearTimeout(timer)
    timer = null
  }
  function start(e: TouchEvent, item: T) {
    cancel()
    held = false
    if (e.touches.length !== 1) return
    const el = e.currentTarget as HTMLElement
    x = e.touches[0]!.clientX
    y = e.touches[0]!.clientY
    timer = setTimeout(() => {
      timer = null
      held = true
      onHold(item, el)
    }, HOLD_MS)
  }
  function move(e: TouchEvent) {
    const touch = e.touches[0]
    if (touch && Math.hypot(touch.clientX - x, touch.clientY - y) > SLOP_PX) cancel()
  }
  function end(e: TouchEvent) {
    cancel()
    // The tap that would follow belongs to the hold: without this, lifting
    // the finger pressed whatever the hold had just put under it.
    if (held && e.cancelable) e.preventDefault()
    held = false
  }
  function menu(e: Event, item: T) {
    e.preventDefault()
    if (held) return
    cancel()
    onHold(item, e.currentTarget as HTMLElement)
  }
  onBeforeUnmount(cancel)
  return { start, move, end, menu }
}
