import type { Ref } from 'vue'

// The clinic-wide half of the calendar's settings (the gear's "De la clínica"),
// shared by the web calendar, its cash close and the staff app:
//
// - flowSteps: the optional steps this clinic marks: the arrival («Marcar la
//   llegada», on by default, as in PracticeHub: pending -> arrived ->
//   processed) and "En consulta" («Marcar "En consulta"», off by default),
//   which also feeds the waits and session times of Informes › Flujo de
//   pacientes. Taking the money is always there and is not a step; charging
//   a visit is what says the patient came (utils/completeVisit stamps the
//   arrival nobody marked). "Pasa a cobro" was a step too until 6 Dec 2026
//   (20261206170512_calendar_flow_arrival_only.sql); a row that still lists
//   it is read without it. "En consulta" was retired with it and came back
//   as an option on 10 Dec 2026.
// - requiresProcessed: closing the cash waits until no visit of the day is
//   left unprocessed.
// - countCash: closing asks for the cash taken today and says what is missing.
//
// Columns from 20261130100045_calendar_checkout_settings.sql. The account id
// is passed in rather than read from the web's store, because the app (mobile/)
// keeps its own (usePractitionerContext). Read once per account per session,
// like useReminderSettings: it changes from the gear, not mid-visit.

export type CalendarFlowStep = 'arrived' | 'withp'
export const CALENDAR_FLOW_STEPS: readonly CalendarFlowStep[] = ['arrived', 'withp']
/** What a clinic that never opened the gear marks: the arrival only (the column's default). */
export const DEFAULT_CALENDAR_FLOW_STEPS: readonly CalendarFlowStep[] = ['arrived']

export interface CalendarClinicSettings {
  flowSteps: CalendarFlowStep[]
  requiresProcessed: boolean
  countCash: boolean
}

/** The columns' defaults: what a clinic that never opened the gear gets. */
export function defaultCalendarClinicSettings(): CalendarClinicSettings {
  return { flowSteps: [...DEFAULT_CALENDAR_FLOW_STEPS], requiresProcessed: true, countCash: false }
}

export function useCalendarClinicSettings(accountId: Ref<string | null | undefined>) {
  const supabase = useSupabaseClient()
  const cache = useState<Record<string, CalendarClinicSettings>>('calendar-clinic-settings', () => ({}))

  /** The defaults until loaded, so nothing waits on the read to draw. */
  const settings = computed<CalendarClinicSettings>(() => (accountId.value ? cache.value[accountId.value] : null) ?? defaultCalendarClinicSettings())
  const loaded = computed(() => !!accountId.value && !!cache.value[accountId.value])

  async function ensure(force = false): Promise<CalendarClinicSettings> {
    const id = accountId.value
    if (!id) return defaultCalendarClinicSettings()
    if (!force && cache.value[id]) return cache.value[id]
    const { data, error } = await (supabase as any)
      .from('accounts')
      .select('calendar_flow_steps, cash_close_requires_processed, cash_close_count_cash')
      .eq('id', id)
      .maybeSingle()
    // A database behind this migration answers with an error (the columns do
    // not exist yet): the defaults stand, which is how the calendar behaved
    // before these settings.
    if (error || !data) return defaultCalendarClinicSettings()
    const row = data as { calendar_flow_steps: string[] | null; cash_close_requires_processed: boolean | null; cash_close_count_cash: boolean | null }
    const out: CalendarClinicSettings = {
      flowSteps: CALENDAR_FLOW_STEPS.filter((s) => (row.calendar_flow_steps ?? DEFAULT_CALENDAR_FLOW_STEPS).includes(s)),
      requiresProcessed: row.cash_close_requires_processed ?? true,
      countCash: row.cash_close_count_cash ?? false,
    }
    cache.value = { ...cache.value, [id]: out }
    return out
  }

  /** Save a change. Returns the error to show, or null. The guard trigger
   *  (accounts_guard_settings) refuses it without the page's permission. */
  async function save(patch: Partial<CalendarClinicSettings>): Promise<string | null> {
    const id = accountId.value
    if (!id) return 'No account'
    const row: Record<string, unknown> = {}
    if (patch.flowSteps) row.calendar_flow_steps = CALENDAR_FLOW_STEPS.filter((s) => patch.flowSteps!.includes(s))
    if (patch.requiresProcessed !== undefined) row.cash_close_requires_processed = patch.requiresProcessed
    if (patch.countCash !== undefined) row.cash_close_count_cash = patch.countCash
    const { data, error } = await (supabase as any).from('accounts').update(row).eq('id', id).select('id')
    if (error) return error.message as string
    if (!((data as unknown[] | null) ?? []).length) return 'Not saved'
    cache.value = { ...cache.value, [id]: { ...settings.value, ...patch } }
    return null
  }

  return { settings, loaded, ensure, save }
}

