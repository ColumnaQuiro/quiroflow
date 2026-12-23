// «Con notas» in the calendar's ··· menu (canvas QKpfEtxh…, option C, Dec
// 2026): the week prints as a sheet per practitioner with the notes, instead
// of everyone on one sheet without. The toolbar turns it on and
// PrintCalendarSheets reads it.
//
// On until someone turns it off, as the day's sheets always carry the notes:
// it began off, and a clinic that wanted them had to find the switch on every
// computer. Remembered per device, like the months.
const PRINT_NOTES_KEY = 'quiroflow-calendar-print-week-notes'

export function useCalendarPrintNotes() {
  const state = useState<boolean>('calendar-print-week-notes', () => true)
  const loaded = useState<boolean>('calendar-print-week-notes-loaded', () => false)
  // After mount, as useCalendarMonths does: the server renders the default.
  onMounted(() => {
    if (loaded.value) return
    loaded.value = true
    try {
      state.value = localStorage.getItem(PRINT_NOTES_KEY) !== '0'
    } catch {
      // Storage blocked: it starts on.
    }
  })
  const weekNotes = computed({
    get: () => state.value,
    set: (on: boolean) => {
      state.value = on
      try {
        localStorage.setItem(PRINT_NOTES_KEY, on ? '1' : '0')
      } catch {
        // Storage blocked: remembered for this visit only.
      }
    },
  })
  return { weekNotes }
}
