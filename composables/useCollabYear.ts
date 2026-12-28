import type { CollabYearMonth } from './useCollabMonth'

/** A year of the owner's accounts (server/api/collaborators/year.get.ts). */
export function useCollabYear(year: Ref<number>) {
  const call = useCollabApi()
  const months = ref<CollabYearMonth[]>([])
  const loading = ref(true)
  const failed = ref(false)
  let run = 0
  async function load() {
    const mine = ++run
    loading.value = true
    failed.value = false
    try {
      const r = await call<{ months: CollabYearMonth[] }>('year', { query: { year: String(year.value) } })
      if (mine !== run) return
      months.value = r.months
    } catch {
      if (mine !== run) return
      failed.value = true
    }
    loading.value = false
  }
  onMounted(load)
  watch(year, load)
  const thisYear = new Date().getFullYear()
  const years = [thisYear, thisYear - 1, thisYear - 2]
  return { months, loading, failed, load, years }
}
