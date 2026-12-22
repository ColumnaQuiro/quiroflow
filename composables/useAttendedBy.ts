// «Atendido por» of a visit on duty («Sala abierta»): who has it, choosing
// somebody by hand, and «Atender». One for the web's window and the app's
// sheet (components/calendar/AttendedBy.vue, mobile/components/AttendedBy.vue).
//
// Relative imports, not ~/: composables/ is auto-imported by mobile/ too.
import { computed, ref, watch } from 'vue'
import { ATTENDED_COLUMNS, attendVisit, type AttendedRow } from '../utils/attendVisit'

export interface AttendedVisit {
  id: string
  status: string
  starts_at: string
  practitioner_id: string | null
  flow_with_practitioner_at?: string | null
  practitioner_by_flow?: boolean | null
}

export function useAttendedBy(options: {
  supabase: any
  visit: () => AttendedVisit
  practitioners: () => { id: string }[]
  me: () => string | null | undefined
  isToday: () => boolean
  onChanged: (row: AttendedRow) => void
  t: (en: string, es: string) => string
}) {
  const { t } = options
  const busy = ref(false)
  const error = ref('')
  // What was just written, until the visit itself comes back with it.
  const written = ref<AttendedRow | null>(null)
  const chosen = ref<string | null>(null)
  watch(
    () => [options.visit().practitioner_id, options.visit().flow_with_practitioner_at],
    () => (written.value = null),
  )
  const now = computed(() => written.value ?? options.visit())
  const who = computed(() => chosen.value ?? now.value.practitioner_id ?? '')
  const pressedAt = computed(() => now.value.flow_with_practitioner_at ?? null)
  const byFlow = computed(() => !!now.value.practitioner_by_flow)
  const canAttend = computed(() => {
    const me = options.me()
    return options.visit().status === 'booked' && !pressedAt.value && options.isToday() && options.practitioners().some((p) => p.id === me) && (!who.value || who.value === me)
  })

  function land(row: AttendedRow | null, why: string | null): boolean {
    busy.value = false
    chosen.value = null
    if (!row) {
      error.value = why ?? t("It wasn't saved. Reload and try again.", 'No se ha guardado. Recarga e inténtalo de nuevo.')
      return false
    }
    written.value = row
    options.onChanged(row)
    return true
  }
  async function choose(id: string): Promise<boolean> {
    if (!id || busy.value || id === who.value) return false
    busy.value = true
    error.value = ''
    chosen.value = id
    const { data, error: e } = await options.supabase.from('appointments').update({ practitioner_id: id }).eq('id', options.visit().id).select(ATTENDED_COLUMNS)
    return land(((data ?? []) as unknown as AttendedRow[])[0] ?? null, e?.message ?? null)
  }
  async function attend(): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    const { row, error: e } = await attendVisit(options.supabase, options.visit().id)
    return land(row, e)
  }
  return { busy, error, who, pressedAt, byFlow, canAttend, choose, attend }
}
