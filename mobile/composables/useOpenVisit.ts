// The visit this person has started and not finished, so any screen can offer
// the way back to it (components/StaffVisitStrip.vue). Kept on this device,
// as an id and a time only: the name is read again from the day. One at a
// time -- starting another takes its place.
interface OpenVisit { id: string; at: number; member: string }

const KEY = 'quiroflow_open_visit'
const stored = ref<OpenVisit | null>(null)
let loaded = false

export function useOpenVisit() {
  const { context } = usePractitionerContext()
  if (!loaded && import.meta.client) {
    loaded = true
    try {
      stored.value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as OpenVisit | null
    } catch {}
  }
  function save(v: OpenVisit | null) {
    stored.value = v
    try {
      if (v) localStorage.setItem(KEY, JSON.stringify(v))
      else localStorage.removeItem(KEY)
    } catch {}
  }
  const openVisit = computed(() => (stored.value && stored.value.member === context.value?.teamMemberId ? stored.value : null))
  /** Started, or opened again: the clock keeps running from the first time. */
  function open(id: string) {
    const member = context.value?.teamMemberId
    if (member && openVisit.value?.id !== id) save({ id, at: Date.now(), member })
  }
  function close(id: string) {
    if (stored.value?.id === id) save(null)
  }
  return { openVisit, open, close }
}
