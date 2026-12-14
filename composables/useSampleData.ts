// «Probar con datos de ejemplo»: the invented practice a new clinic can load
// and delete (supabase/migrations/20261214074836_sample_data.sql). Loading and
// deleting are RPCs that run in one transaction each; this holds what is
// loaded, for the dashboard's banner and the «Ejemplo» mark beside each
// sample patient's name.
//
// One read per account per session, shared by every mark on the page: the
// mark only needs to know which ids are sample, and there are at most twelve.

export interface SampleDataSummary {
  patients: number
  appointments: number
  payments: number
  patientIds: string[]
}

const EMPTY: SampleDataSummary = { patients: 0, appointments: 0, payments: 0, patientIds: [] }

type RpcSummary = { patients?: number; appointments?: number; payments?: number; patient_ids?: string[] }

function fromRpc(data: unknown): SampleDataSummary {
  const s = (data ?? {}) as RpcSummary
  return { patients: s.patients ?? 0, appointments: s.appointments ?? 0, payments: s.payments ?? 0, patientIds: s.patient_ids ?? [] }
}

export function useSampleData() {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const summary = useState<SampleDataSummary>('sample-data', () => ({ ...EMPTY }))
  const loadedFor = useState<string | null>('sample-data-account', () => null)
  const pending = useState<Promise<void> | null>('sample-data-pending', () => null)

  const ids = computed(() => new Set(summary.value.patientIds))
  const present = computed(() => summary.value.patients > 0)

  async function refresh() {
    const accountId = store.accountId
    if (!accountId) return
    const { data, error } = await supabase.rpc('sample_data_summary' as never, { p_account_id: accountId } as never)
    if (error) throw error
    summary.value = fromRpc(data)
    loadedFor.value = accountId
  }

  /** Reads once per account; every caller after the first waits on the same read. */
  function ensure(): Promise<void> {
    if (!import.meta.client || !store.accountId) return Promise.resolve()
    if (loadedFor.value === store.accountId) return Promise.resolve()
    if (!pending.value) {
      // A failed read leaves the marks and the banner off rather than breaking the page.
      pending.value = refresh()
        .catch(() => {})
        .finally(() => {
          pending.value = null
        })
    }
    return pending.value
  }

  async function load() {
    const { data, error } = await supabase.rpc('load_sample_data' as never, { p_account_id: store.accountId! } as never)
    if (error) throw error
    summary.value = fromRpc(data)
    loadedFor.value = store.accountId
  }

  async function clear() {
    const { error } = await supabase.rpc('clear_sample_data' as never, { p_account_id: store.accountId! } as never)
    if (error) throw error
    summary.value = { ...EMPTY }
    loadedFor.value = store.accountId
  }

  return {
    summary,
    present,
    ensure,
    refresh,
    load,
    clear,
    isSample: (id: string | null | undefined) => !!id && ids.value.has(id),
  }
}
