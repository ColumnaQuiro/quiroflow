// What "+ › Nueva cita" in the top bar (components/AppNewMenu.vue) does when
// the calendar is already on screen: open the calendar's own create panel in
// place. Anywhere else it goes to /calendar?new=1, which the calendar reads
// once on load -- a second navigation to the same page would not run that
// again.
//
// The calendar registers its handler while it is mounted. Module state, not
// useState: a function cannot be serialised for the server render, and it is
// only ever set from onMounted, so it never exists on the server.
const handler = shallowRef<(() => void) | null>(null)

export function useNewAppointmentHandler() {
  /** For the calendar: offer `fn` while this component is mounted. */
  function provide(fn: () => void) {
    onMounted(() => (handler.value = fn))
    onUnmounted(() => {
      if (handler.value === fn) handler.value = null
    })
  }
  return { handler, provide }
}
