// The calendar at a location with «Sala abierta» on: which visits are seen by
// whoever is on duty, the places each start has (get_open_room_calendar), and
// the day's columns -- «De turno» and one per practitioner instead of one per
// room (utils/openRoom.ts, design canvas WKR1feYffPRc38wdWyRzSv, option 2A).
//
// Off, everything here is empty and the calendar is the one it always was.
//
// Relative imports, not ~/: composables/ is auto-imported by mobile/ too.
import { computed, ref } from 'vue'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import { toDateKey } from '../utils/localDates'
import { DUTY_COLUMN, practitionerColumn, type DutySlot } from '../utils/openRoom'

type SlotRow = Database['public']['Functions']['get_open_room_calendar']['Returns'][number]

export interface OpenRoomType {
  id: string
  name: string
  duration_minutes: number
  archived_at?: string | null
  class_capacity?: number | null
  on_duty?: boolean | null
}

export interface OpenRoomCalendarOptions {
  supabase: SupabaseClient<Database>
  clinicId: () => string | null | undefined
  /** The locations with the switch on (calendar_reference). */
  openClinicIds: () => string[]
  types: () => OpenRoomType[]
  view: () => 'day' | 'workweek' | 'week' | 'month'
  /** «Todas las clínicas»: its columns stay each clinic's rooms. */
  grouped: () => boolean
  bounds: () => { start: Date; end: Date }
}

export function useOpenRoomCalendar(options: OpenRoomCalendarOptions) {
  const dutyTypes = computed(() => {
    const clinicId = options.clinicId()
    if (!clinicId || !options.openClinicIds().includes(clinicId)) return []
    return options.types().filter((x) => x.on_duty && x.class_capacity == null)
  })
  const dutyTypeIds = computed(() => new Set(dutyTypes.value.map((x) => x.id)))
  /** Whether this location has a type seen by whoever is on duty. */
  const on = computed(() => dutyTypes.value.some((x) => !x.archived_at) && !options.grouped())
  /** Whether the day's columns are «De turno» and the practitioners. */
  const dayOn = computed(() => on.value && options.view() === 'day')
  const isDuty = (row: { appointment_type_id?: string | null }) => on.value && !!row.appointment_type_id && dutyTypeIds.value.has(row.appointment_type_id)

  const rows = ref<SlotRow[]>([])
  let token = 0
  async function load() {
    const run = ++token
    const clinicId = options.clinicId()
    if (!on.value || !clinicId || options.view() === 'month') {
      rows.value = []
      return
    }
    const { start, end } = options.bounds()
    const { rows: read, failed } = await readEveryPage((a, b) =>
      options.supabase
        .rpc('get_open_room_calendar', { p_clinic_id: clinicId, p_from: start.toISOString(), p_to: end.toISOString() })
        .order('starts_at')
        .order('appointment_type_id')
        .range(a, b),
    )
    if (run !== token) return
    // The visits are on screen all the same: what is missing is how many more
    // fit, and the starts say so by drawing no free place.
    if (failed) console.error('calendar: open room places failed')
    rows.value = read as typeof rows.value
  }

  const byDay = computed(() => {
    const out = new Map<string, DutySlot[]>()
    for (const r of rows.value) {
      const at = new Date(r.starts_at)
      const key = toDateKey(at)
      const slot = { typeId: r.appointment_type_id, start: at.getHours() * 60 + at.getMinutes(), places: r.places, taken: r.taken, freeIds: r.free_ids ?? [], busyIds: r.busy_ids ?? [] }
      const list = out.get(key)
      if (list) list.push(slot)
      else out.set(key, [slot])
    }
    return out
  })
  /** One day's starts, in minutes from the grid's first hour. */
  function slotsOn(dayKey: string, startHour: number): DutySlot[] {
    return (byDay.value.get(dayKey) ?? []).map((s) => ({ ...s, start: s.start - startHour * 60 }))
  }

  /** The column a visit is drawn in while the day is «De turno» + practitioners; null for nobody's. */
  function columnOf(row: { appointment_type_id?: string | null; practitioner_id?: string | null }): string | null {
    if (isDuty(row)) return DUTY_COLUMN
    return row.practitioner_id ? practitionerColumn(row.practitioner_id) : null
  }

  return { on, dayOn, dutyTypes, dutyTypeIds, isDuty, load, slotsOn, columnOf }
}
