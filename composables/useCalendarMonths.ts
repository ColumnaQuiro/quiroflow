// The months at the left of the calendar (canvas 4RvjrkfM…, option B, Dec
// 2026), as PracticeHub has them: two by default, one, or none. With none the
// month goes back to a row over the grid (CalendarMonthStrip).
//
// While they are shown, the app's sidebar folds to its icons on the calendar,
// so the two columns together take less width than the full menu did. Its own
// button at the bottom still opens it there, and that is remembered too.
//
// Per device, like the sidebar's collapse: how much room a screen has is
// about the screen, not the person.
export type MonthsShown = 0 | 1 | 2

const MONTHS_KEY = 'quiroflow-calendar-months'
const NAV_KEY = 'quiroflow-calendar-nav-open'

export function useCalendarMonths() {
  const months = useState<MonthsShown>('calendar-months', () => 2)
  // What the toolbar's button brings back after hiding them.
  const last = useState<1 | 2>('calendar-months-last', () => 2)
  const navOpen = useState<boolean>('calendar-nav-open', () => false)
  const loaded = useState<boolean>('calendar-months-loaded', () => false)
  // Read after mount, as the sidebar reads its own: the server renders the
  // default, and reading it during setup would not match that render.
  onMounted(() => {
    if (loaded.value) return
    loaded.value = true
    try {
      const [shown, before] = (localStorage.getItem(MONTHS_KEY) ?? '').split(',')
      if (before === '1' || before === '2') last.value = Number(before) as 1 | 2
      if (shown === '0' || shown === '1' || shown === '2') months.value = Number(shown) as MonthsShown
      navOpen.value = localStorage.getItem(NAV_KEY) === '1'
    } catch {
      // Storage blocked: the default stands.
    }
  })
  function save(key: string, value: string) {
    try {
      localStorage.setItem(key, value)
    } catch {
      // Storage blocked: remembered for this visit only.
    }
  }
  function setMonths(value: MonthsShown) {
    months.value = value
    if (value !== 0) last.value = value
    save(MONTHS_KEY, `${value},${last.value}`)
  }
  function setNavOpen(value: boolean) {
    navOpen.value = value
    save(NAV_KEY, value ? '1' : '0')
  }
  return {
    months: readonly(months),
    navOpen: readonly(navOpen),
    setMonths,
    setNavOpen,
    toggleMonths: () => setMonths(months.value === 0 ? last.value : 0),
  }
}
