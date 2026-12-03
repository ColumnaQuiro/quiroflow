// "Expand the calendar" (the calendar toolbar's button): on the calendar page
// the sidebar folds to its icons and the month shows as one row over the
// grid, so the week's room columns get the width for the patients' names.
// The sidebar goes back to how it was on every other page.
//
// Per device, like the sidebar's own collapse it rides on: a "give me more
// room" preference, not something to sync between a laptop and an iPad.
const STORAGE_KEY = 'quiroflow-calendar-wide'

export function useCalendarWide() {
  const wide = useState<boolean>('calendar-wide', () => false)
  const loaded = useState<boolean>('calendar-wide-loaded', () => false)
  // Read after mount, as the sidebar reads its own: the server renders
  // without it, and reading it during setup would not match that render.
  onMounted(() => {
    if (loaded.value) return
    loaded.value = true
    wide.value = localStorage.getItem(STORAGE_KEY) === '1'
  })
  function setWide(value: boolean) {
    wide.value = value
    localStorage.setItem(STORAGE_KEY, value ? '1' : '0')
  }
  return { wide: readonly(wide), setWide, toggleWide: () => setWide(!wide.value) }
}
