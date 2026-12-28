import type { Ref } from 'vue'

// The day in /calendar?date=YYYY-MM-DD, taken out of the address once read:
// left there, a refresh days later would reopen that day. Watched, because
// "Ver citas" in the bell's panel names a day with the calendar already on
// screen. The page reads the first one itself, so its first load is that day.
export function useCalendarDayQuery(anchorDate: Ref<Date>) {
  const route = useRoute()
  onMounted(() => {
    watch(() => route.query.date, (date) => {
      if (date === undefined) return
      const day = calendarDayFromQuery(date)
      if (day && toDateKey(day) !== toDateKey(anchorDate.value)) anchorDate.value = day
      navigateTo({ query: { ...route.query, date: undefined } }, { replace: true })
    }, { immediate: true })
  })
}
