import { shortPatientName } from '../../utils/appointmentBlock'
import { tapPick, type PlacePick } from '../utils/placePicks'

// The agenda while a visit is being placed on it (opened by
// usePlaceInCalendar, 8 Dec 2026, canvas C4): who and what is being placed,
// read from the query, and the moments tapped so far.
//
// Booking takes as many moments as are tapped, on any day, as the web
// calendar's pick mode; a move takes one, and another tap changes it.

export interface PlaceInfo {
  name: string
  typeName: string | null
  duration: number
  move: { id: string; startsAt: string; endsAt: string; roomId: string | null; practitionerId: string | null; typeId: string | null } | null
}

export function usePlacingVisit(day: Ref<string>, timeZone: Ref<string>) {
  const supabase = useSupabaseClient()
  const route = useRoute()
  const router = useRouter()
  const t = useT()
  const { showToast } = useToast()

  const placing = computed(() => {
    const q = route.query
    if (q.place !== '1' || typeof q.patient !== 'string') return null
    const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
    return { patientId: q.patient, typeId: str(q.type), practitionerId: str(q.practitioner), move: str(q.move), plan: q.plan === '1', at: str(q.at) }
  })
  const info = ref<PlaceInfo | null>(null)
  const picks = ref<PlacePick[]>([])

  watch(placing, async (p, before) => {
    // The query is read anew on every navigation; the same request keeps its picks.
    if (p && before && JSON.stringify(p) === JSON.stringify(before)) return
    picks.value = []
    info.value = null
    if (!p) return
    if (typeof route.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(route.query.day)) day.value = route.query.day
    // The time already chosen in the booking sheet ("Elegir varias en el calendario").
    const at = p.at ? new Date(p.at) : null
    if (at && !Number.isNaN(at.getTime())) {
      const { hour, minute } = wallClock(at, timeZone.value)
      picks.value = [{ date: clinicDateOf(at, timeZone.value), minute: hour * 60 + minute, practitionerId: p.practitionerId }]
    }
    const [patient, type, moving] = await Promise.all([
      supabase.from('patients').select('first_name, last_name').eq('id', p.patientId).maybeSingle(),
      p.typeId ? supabase.from('appointment_types').select('name, duration_minutes').eq('id', p.typeId).maybeSingle() : Promise.resolve({ data: null }),
      p.move ? supabase.from('appointments').select('id, starts_at, ends_at, room_id, practitioner_id, appointment_type_id').eq('id', p.move).maybeSingle() : Promise.resolve({ data: null }),
    ])
    if (placing.value?.patientId !== p.patientId || placing.value.move !== p.move) return
    const pt = patient.data as { first_name: string; last_name: string | null } | null
    const ty = type.data as { name: string; duration_minutes: number | null } | null
    const mv = moving.data as { id: string; starts_at: string; ends_at: string; room_id: string | null; practitioner_id: string | null; appointment_type_id: string | null } | null
    const duration = mv ? Math.round((Date.parse(mv.ends_at) - Date.parse(mv.starts_at)) / 60000) : (ty?.duration_minutes ?? 30)
    info.value = {
      name: pt ? shortPatientName(pt.first_name, pt.last_name) : '',
      typeName: ty?.name ?? null,
      duration: Math.max(5, duration),
      move: mv ? { id: mv.id, startsAt: mv.starts_at, endsAt: mv.ends_at, roomId: mv.room_id, practitionerId: mv.practitioner_id, typeId: mv.appointment_type_id } : null,
    }
  }, { immediate: true })

  const startOf = (p: PlacePick) => new Date(wallClockToUtc(p.date, `${String(Math.floor(p.minute / 60)).padStart(2, '0')}:${String(p.minute % 60).padStart(2, '0')}`, timeZone.value)).toISOString()
  /** What the booking sheet takes: each moment as a start, with whose column and room it was tapped in. */
  const chosen = computed(() => picks.value.map((p) => ({ startsAt: startOf(p), practitionerId: p.practitionerId, roomId: p.roomId ?? null })))

  function tap(p: PlacePick) {
    if (Date.parse(startOf(p)) < Date.now()) {
      showToast(t('That time has already passed. Pick a later one.', 'Esa hora ya ha pasado. Elige una posterior.'))
      return
    }
    picks.value = placing.value?.move ? [p] : tapPick(picks.value, p, info.value?.duration ?? 30)
    navigator.vibrate?.(10)
  }
  const removePick = (i: number) => (picks.value = picks.value.filter((_, x) => x !== i))

  function leave(message?: string) {
    picks.value = []
    if (message) showToast(message)
    if (window.history.state?.back) router.back()
    else router.replace({ path: '/calendar', query: { day: day.value } })
  }

  return { placing, info, picks, chosen, tap, removePick, leave }
}
