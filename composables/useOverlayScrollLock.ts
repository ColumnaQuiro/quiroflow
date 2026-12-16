// Stops the page behind an open modal or sheet from scrolling, for as long as
// at least one is open.
//
// The staff layout never scrolls the document (its columns scroll inside a
// h-screen shell), but the patient portal, the public pages and the sign-in
// screens do, and a wheel over a dialog there moved the page underneath it.
// Overlays nest -- a confirm on top of a sheet -- so this counts them, and
// only the last one to close gives the scroll back.
let open = 0
let previous = ''

export function useOverlayScrollLock() {
  onMounted(() => {
    if (open === 0) {
      previous = document.documentElement.style.overflow
      document.documentElement.style.overflow = 'hidden'
    }
    open++
  })
  onBeforeUnmount(() => {
    open = Math.max(0, open - 1)
    if (open === 0) document.documentElement.style.overflow = previous
  })
}
