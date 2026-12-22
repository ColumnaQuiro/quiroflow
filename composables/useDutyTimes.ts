// The desk booking a type seen by whoever is on duty («Sala abierta»): how
// full each start is and the next ones with a place, from the same reading the
// calendar draws (get_open_room_calendar). Nothing is read while the type
// chosen goes with a practitioner.
//
// Relative imports, not ~/: composables/ is auto-imported by mobile/ too.
import { ref, watch } from 'vue'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import { addDays, startOfDay } from '../utils/localDates'

export type DutyTime = Database['public']['Functions']['get_open_room_calendar']['Returns'][number]

export function useDutyTimes(options: {
  supabase: SupabaseClient<Database>
  clinicId: () => string | null | undefined
  /** The type on duty being booked; null for one that is not. */
  typeId: () => string | null
  /** The first day to read, and how many. */
  from: () => Date
  days?: number
}) {
  const times = ref<DutyTime[]>([])
  const loaded = ref(false)
  let token = 0
  async function load() {
    const run = ++token
    const clinicId = options.clinicId()
    const typeId = options.typeId()
    const from = startOfDay(options.from())
    loaded.value = false
    if (!clinicId || !typeId || Number.isNaN(from.getTime())) {
      times.value = []
      return
    }
    const { rows, failed } = await readEveryPage((a, b) =>
      options.supabase
        .rpc('get_open_room_calendar', { p_clinic_id: clinicId, p_from: from.toISOString(), p_to: addDays(from, options.days ?? 14).toISOString() })
        .order('starts_at')
        .order('appointment_type_id')
        .range(a, b),
    )
    if (run !== token) return
    if (failed) console.error('on duty: places failed')
    times.value = (rows as DutyTime[]).filter((r) => r.appointment_type_id === typeId)
    loaded.value = !failed
  }
  watch(() => [options.clinicId(), options.typeId(), startOfDay(options.from()).getTime()], load, { immediate: true })

  function at(start: Date): DutyTime | null {
    return times.value.find((x) => Date.parse(x.starts_at) === start.getTime()) ?? null
  }
  /** The next starts with a place left, from now on. */
  function free(count: number, except?: Date): Date[] {
    const now = Date.now()
    return times.value
      .filter((x) => x.taken < x.places && Date.parse(x.starts_at) > now && Date.parse(x.starts_at) !== except?.getTime())
      .slice(0, count)
      .map((x) => new Date(x.starts_at))
  }
  return { times, loaded, at, free, load }
}
