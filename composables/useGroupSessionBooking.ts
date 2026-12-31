import type { SendChannel } from '../utils/sendRoutes'

// The group-session half of "Nueva cita": what a booking means when the type
// chosen is one with places (Settings › Appointment types › Group session).
//
// Each date is a class_sessions row and each person in it an ordinary
// appointment linked to it. So choosing such a type asks two things a visit
// does not (places, and how many weeks), and answers one first: whether that
// session is already on at that time. If it is, booking gives the patient a
// place in it; if not, booking puts it on the calendar, with or without
// somebody in it.
//
// The panel (components/calendar/NewAppointmentPanel.vue) keeps the questions
// both kinds share: who gives it, when, the room, blocked time and hours.
export interface GroupSessionSlot {
  typeId: string
  practitionerId: string
  startsAt: Date
}
export interface ExistingGroupSession {
  id: string
  clinic_id: string
  room_id: string | null
  starts_at: string
  ends_at: string
  capacity: number
  taken: number
}

export function useGroupSessionBooking(opts: {
  /** The slot being booked, or null while the type is a visit or the slot is incomplete. */
  slot: () => GroupSessionSlot | null
  /** The chosen type's own number of places; null for a visit. */
  typeCapacity: () => number | null
}) {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const { fire } = useAutomations()
  const t = useT()

  const places = ref<number | ''>('')
  const weeks = ref<number | ''>(1)
  watch(opts.typeCapacity, (n) => { places.value = n ?? '' }, { immediate: true })
  const weekCount = computed(() => Math.max(1, Math.min(52, Math.floor(Number(weeks.value)) || 1)))
  const placeCount = computed(() => Math.max(0, Math.min(200, Math.floor(Number(places.value)) || 0)))

  const existing = ref<ExistingGroupSession | null>(null)
  const left = computed(() => (existing.value ? Math.max(0, existing.value.capacity - existing.value.taken) : 0))

  // The same three columns as the unique index class_sessions_one_per_slot,
  // so what is found here is exactly what an insert would collide with.
  async function find(slot: GroupSessionSlot): Promise<ExistingGroupSession | null> {
    const { data } = await supabase
      .from('class_sessions')
      .select('id, clinic_id, room_id, starts_at, ends_at, capacity')
      .eq('appointment_type_id', slot.typeId)
      .eq('practitioner_id', slot.practitionerId)
      .eq('starts_at', slot.startsAt.toISOString())
      .is('cancelled_at', null)
      .maybeSingle()
    if (!data) return null
    const { count } = await supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('class_session_id', data.id).is('deleted_at', null).neq('status', 'cancelled')
    return { ...data, taken: count ?? 0 }
  }
  let run = 0
  async function refresh() {
    const mine = ++run
    const slot = opts.slot()
    if (!slot) {
      existing.value = null
      return
    }
    const found = await find(slot)
    if (mine === run) existing.value = found
  }
  watch(
    () => {
      const s = opts.slot()
      return s ? `${s.typeId}|${s.practitionerId}|${s.startsAt.getTime()}` : ''
    },
    refresh,
    { immediate: true },
  )

  // Puts the session on, on every date. Says why when it cannot.
  async function create(starts: Date[], minutes: number, where: { clinicId: string; roomId: string | null }): Promise<string | null> {
    const slot = opts.slot()
    if (!slot) return t('Choose the session, who runs it and when.', 'Elige la sesión, quién la da y cuándo.')
    const { error } = await supabase.from('class_sessions').insert(
      starts.map((s) => ({
        account_id: store.accountId!,
        clinic_id: where.clinicId,
        appointment_type_id: slot.typeId,
        practitioner_id: slot.practitionerId,
        room_id: where.roomId,
        starts_at: s.toISOString(),
        ends_at: new Date(s.getTime() + minutes * 60_000).toISOString(),
        capacity: placeCount.value,
        created_by: store.teamMember?.id ?? null,
      })),
    )
    if (!error) return null
    return error.code === '23505' ? t('That session is already on at one of those times.', 'Esa sesión ya está puesta a una de esas horas.') : error.message
  }

  // Gives somebody a place in a session. The database refuses it when it is full.
  async function addPlace(session: ExistingGroupSession, patientId: string, extra: { note: string | null; sendConfirmation: boolean; confirmBy?: SendChannel | null }): Promise<string | null> {
    const slot = opts.slot()
    if (!slot) return t('Choose the session, who runs it and when.', 'Elige la sesión, quién la da y cuándo.')
    const { data, error } = await supabase
      .from('appointments')
      .insert({
        account_id: store.accountId!,
        clinic_id: session.clinic_id,
        patient_id: patientId,
        appointment_type_id: slot.typeId,
        practitioner_id: slot.practitionerId,
        room_id: session.room_id,
        starts_at: session.starts_at,
        ends_at: session.ends_at,
        status: 'booked',
        source: 'staff',
        note: extra.note,
        class_session_id: session.id,
      })
      .select('id')
      .single()
    if (error || !data) return error?.code === '23505' ? t('They already have a place in this session.', 'Ya tiene plaza en esta sesión.') : (error?.message ?? t('Could not create appointment.', 'No se ha podido crear la cita.'))
    fire('appointment.booked', { patientId, appointmentId: data.id, quiet: !extra.sendConfirmation })
    if (extra.sendConfirmation) useStaffFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId: data.id, channel: extra.confirmBy } }).catch(() => {})
    return null
  }

  /**
   * Puts the session on when it is not already, then the patient's place in
   * the first of its dates. Looked up again first, so a second press after a
   * failure -- or a colleague a moment earlier -- adds to the session that is
   * there instead of failing on it. The patient's id is asked for only once
   * the session is in, because asking may create them; null means that failed
   * and has already said why. Returns what went wrong, or null.
   */
  async function save(
    starts: Date[],
    minutes: number,
    where: { clinicId: string; roomId: string | null },
    patient: { id: () => Promise<string | null>; note: string | null; sendConfirmation: boolean; confirmBy?: SendChannel | null } | null,
  ): Promise<string | null> {
    const slot = opts.slot()
    if (!slot || !starts[0]) return t('Choose the session, who runs it and when.', 'Elige la sesión, quién la da y cuándo.')
    // The first date being booked, which is not the one in the form when that
    // one did not fit and was skipped.
    const first = { ...slot, startsAt: starts[0] }
    let session = await find(first)
    if (!session) {
      const problem = await create(starts, minutes, where)
      if (problem || !patient) return problem
      session = await find(first)
    }
    if (!patient) return null
    const patientId = await patient.id()
    if (!patientId) return null
    if (!session) return t('Could not create appointment.', 'No se ha podido crear la cita.')
    const problem = await addPlace(session, patientId, patient)
    if (problem) await refresh()
    return problem
  }

  return { places, weeks, weekCount, placeCount, existing, left, save }
}
