// The checkout's «Próxima cita» for a type seen by whoever is on duty («Sala
// abierta»): the week's starts with a place left, from the same reading the
// calendar draws, instead of one practitioner's free times.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import { addDays } from '../utils/localDates'
import { dutyDaySlots, type DutyDaySlot } from '../utils/openRoom'
import { useDutyTimes } from '../composables/useDutyTimes'

export function useNextOnDuty(options: {
  supabase: SupabaseClient<Database>
  clinicId: () => string | null | undefined
  /** The next visit's type when it is on duty; null otherwise. */
  typeId: () => string | null
  /** Monday of the week on screen. */
  weekStart: () => Date | null
}) {
  const duty = useDutyTimes({ supabase: options.supabase, clinicId: options.clinicId, typeId: () => (options.weekStart() ? options.typeId() : null), from: () => options.weekStart() ?? new Date(0), days: 7 })

  /** The first start with a place from then on, within two weeks. */
  async function firstFree(from: Date): Promise<Date | null> {
    const clinicId = options.clinicId()
    const typeId = options.typeId()
    if (!clinicId || !typeId) return null
    const { rows } = await readEveryPage((a, b) =>
      options.supabase.rpc('get_open_room_calendar', { p_clinic_id: clinicId, p_from: from.toISOString(), p_to: addDays(from, 14).toISOString() }).order('starts_at').order('appointment_type_id').range(a, b),
    )
    const row = (rows as { appointment_type_id: string; starts_at: string; places: number; taken: number }[]).find((r) => r.appointment_type_id === typeId && r.taken < r.places && Date.parse(r.starts_at) >= from.getTime())
    return row ? new Date(row.starts_at) : null
  }

  /** Each day of the week with somebody on duty, and up to `max` of its times. */
  function week(monday: Date, q: { anchorMin: number; max: number; picked: Date[]; plan: Date | null }): { day: Date; slots: DutyDaySlot[] }[] {
    const now = Date.now()
    const out: { day: Date; slots: DutyDaySlot[] }[] = []
    for (let i = 0; i < 7; i++) {
      const day = addDays(monday, i)
      const end = addDays(monday, i + 1)
      const within = (d: Date) => d >= day && d < end
      const starts = duty.times.value.map((x) => ({ at: new Date(x.starts_at), left: x.places - x.taken })).filter((s) => within(s.at))
      const slots = dutyDaySlots({ starts, anchorMin: q.anchorMin, now, max: q.max, picked: q.picked.filter(within), plan: q.plan && within(q.plan) ? q.plan : null })
      if (slots.length) out.push({ day, slots })
    }
    return out
  }
  return { week, firstFree, loaded: duty.loaded }
}
