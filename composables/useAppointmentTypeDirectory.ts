// The clinic's appointment types, read once and shared: the same shape and
// reasoning as useTeamDirectory. Twenty-odd screens -- the care plan, the
// automations, the reports, Settings pages that offer a type, the app's
// waitlist and reports -- each read appointment_types on mount, the same
// handful of rows one more request per navigation.
//
// Archived types are kept, because old visits still name them; a screen that
// offers types to choose from reads `active`. Both come in the order the
// clinic set (orderTypes: sort_order, then name), which is also the order
// the calendar offers them in.
//
// Settings › Appointment types, the onboarding and the importer change the
// list; they call invalidateAppointmentTypeDirectory().
export interface AppointmentTypeDirectoryEntry {
  id: string
  name: string
  color: string
  duration_minutes: number
  default_price_cents: number
  sort_order: number | null
  archived_at: string | null
  stage: string | null
  class_capacity: number | null
}

const COLUMNS = 'id, name, color, duration_minutes, default_price_cents, sort_order, archived_at, stage, class_capacity'

const types = ref<AppointmentTypeDirectoryEntry[] | null>(null)
let pending: Promise<void> | null = null
let loadedFor: string | null = null
let loadedAt = 0
const MAX_AGE_MS = 5 * 60 * 1000

export function invalidateAppointmentTypeDirectory() {
  loadedAt = 0
}

export function useAppointmentTypeDirectory() {
  const supabase = useSupabaseClient()
  const store = useAccountStore()

  async function ensureLoaded() {
    const accountId = store.accountId
    const fresh = loadedFor === accountId && Date.now() - loadedAt < MAX_AGE_MS
    if (types.value && fresh) return
    if (!pending) {
      pending = (async () => {
        const { data, error } = await supabase.from('appointment_types').select(COLUMNS)
        if (error) throw error
        types.value = orderTypes((data ?? []) as AppointmentTypeDirectoryEntry[])
        loadedFor = accountId
        loadedAt = Date.now()
      })().finally(() => {
        pending = null
      })
    }
    await pending
  }

  const all = computed(() => types.value ?? [])
  const active = computed(() => all.value.filter((x) => !x.archived_at))

  /**
   * The list in the shape a Supabase read returns, as useTeamDirectory's
   * read(): `{ data }`, or `{ data: null, error }` when the read failed.
   */
  async function read(which: 'all' | 'active' = 'all'): Promise<{ data: AppointmentTypeDirectoryEntry[]; error: null } | { data: null; error: Error }> {
    try {
      await ensureLoaded()
    } catch (error) {
      return { data: null, error: error instanceof Error ? error : new Error(String(error)) }
    }
    return { data: (which === 'active' ? active : all).value, error: null }
  }

  return { all, active, ensureLoaded, read }
}
