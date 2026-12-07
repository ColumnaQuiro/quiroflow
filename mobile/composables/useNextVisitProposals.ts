import type { BusinessHours } from '../../utils/businessHours'
import type { BookingBusyRange } from '../../utils/bookingSlots'
import { carePlanCadenceLabel, carePlanGapDays } from '../../utils/carePlanCadence'

// The checkout sheet's "Próxima cita" (design E3) and "Sus próximas citas".
//
// The next visit is proposed the way the web's checkout proposes it
// (components/calendar/CheckoutDialog.vue): this visit plus the care plan's
// interval (a visit every 3-4 days on a twice-a-week plan), a week on with no
// plan. From that day on, a handful of times the practitioner is free -- the
// visit's own time of day first, as most patients keep their slot -- read with
// the same hours rules as the app's book sheet (utils/bookingSlots
// staffDayTimes: their hours at this clinic, one-off days, the clinic's
// closures). Any other time is the full book sheet's job, one tap away.
//
// Booking one is the web's staff booking (NewAppointmentPanel, BookVisitSheet
// insertVisit): the same columns, source 'staff', the 'appointment.booked'
// automations and the WhatsApp confirmation -- not to a minor or a
// do-not-contact patient, whom nothing messages.

export interface ProposalVisit {
  id: string
  patient_id: string
  practitioner_id: string | null
  appointment_type_id: string | null
  room_id: string | null
  starts_at: string
  ends_at: string
}
export interface FutureVisit {
  id: string
  starts_at: string
  ends_at: string
  room_id: string | null
  practitioner_id: string | null
  appointment_type_id: string | null
  appointment_types: { name: string | null } | null
  team_members: { full_name: string | null } | null
}
interface Plan { name: string; frequency_value: number; frequency_unit: string; visits_per_period: number | null; total_visits: number | null; started_at: string }

// Staff booking treats "no hours set anywhere" as no restriction (BookVisitSheet).
const FALLBACK_DAY: [string, string][] = [['08:00', '20:00']]
const FALLBACK_HOURS: BusinessHours = { mon: FALLBACK_DAY, tue: FALLBACK_DAY, wed: FALLBACK_DAY, thu: FALLBACK_DAY, fri: FALLBACK_DAY, sat: FALLBACK_DAY, sun: [] }
// First visits and reports are one-offs: the next visit is not another of them.
const ONE_OFF_STAGES = ['first_visit', 'first_visit_offer', 'report']
const DAYS_AHEAD = 21
const MAX_PROPOSALS = 6

// `gapDays`: the days to the next visit when something other than the
// current plan decides them -- a plan chosen in the checkout's "Qué sigue"
// (maintenance every four weeks, a new plan). Null keeps the plan's own.
export function useNextVisitProposals(opts: { visit: () => ProposalVisit | null | undefined; gapDays?: () => number | null }) {
  const supabase = useSupabaseClient()
  const authedFetch = useAuthedFetch()
  const t = useT()
  const { context } = usePractitionerContext()
  const tz = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)

  const loading = ref(true)
  const plan = ref<Plan | null>(null)
  /** Visits the plan still has unbooked; null with no plan or no end. */
  const remaining = ref<number | null>(null)
  const futures = ref<FutureVisit[]>([])
  const proposals = ref<Date[]>([])
  const carryType = ref(false)
  const patientQuiet = ref(false)
  const durationMin = computed(() => {
    const v = opts.visit()
    return v ? Math.max(5, Math.round((Date.parse(v.ends_at) - Date.parse(v.starts_at)) / 60000)) : 30
  })
  const planLabel = computed(() => (plan.value ? carePlanCadenceLabel(plan.value, t) : ''))

  // The hours read by the last load, so the times can be proposed again for
  // another cadence without reading everything again.
  let hours: { clinic: BusinessHours | null; practitioner: BusinessHours | null } | null = null
  async function load() {
    const v = opts.visit()
    const clinicId = context.value?.clinicId
    if (!v || !clinicId) return
    loading.value = true
    const after = new Date(Math.max(Date.now(), Date.parse(v.ends_at))).toISOString()
    const pid = v.practitioner_id
    const none = Promise.resolve({ data: null, error: null })
    const [type, plans, future, clinic, member, links, days, patient] = await Promise.all([
      v.appointment_type_id ? supabase.from('appointment_types').select('stage').eq('id', v.appointment_type_id).maybeSingle() : none,
      supabase.from('care_plans').select('name, frequency_value, frequency_unit, visits_per_period, total_visits, started_at').eq('patient_id', v.patient_id).order('created_at', { ascending: false }).limit(1),
      supabase
        .from('appointments')
        .select('id, starts_at, ends_at, room_id, practitioner_id, appointment_type_id, appointment_types(name), team_members(full_name)')
        .eq('patient_id', v.patient_id)
        .eq('status', 'booked')
        .is('deleted_at', null)
        .neq('id', v.id)
        .gt('starts_at', after)
        .order('starts_at')
        .limit(6),
      supabase.from('clinics').select('business_hours').eq('id', clinicId).maybeSingle(),
      pid ? supabase.from('team_members').select('business_hours').eq('id', pid).maybeSingle() : none,
      pid ? supabase.from('team_member_clinics').select('team_member_id, clinic_id, business_hours').eq('team_member_id', pid) : none,
      pid ? supabase.from('shift_days').select('team_member_id, day, ranges').eq('team_member_id', pid).gte('day', new Date().toISOString().slice(0, 10)) : none,
      supabase.from('patients').select('is_minor, do_not_contact').eq('id', v.patient_id).maybeSingle(),
    ])
    carryType.value = !!v.appointment_type_id && !type.error && !ONE_OFF_STAGES.includes((type.data as { stage?: string } | null)?.stage ?? '')
    plan.value = ((plans.data as Plan[] | null) ?? [])[0] ?? null
    futures.value = (future.data as unknown as FutureVisit[] | null) ?? []
    const p = patient.data as { is_minor: boolean; do_not_contact: boolean } | null
    patientQuiet.value = !!p && (p.is_minor || p.do_not_contact)

    remaining.value = null
    if (plan.value?.total_visits) {
      const { count } = await supabase
        .from('appointments')
        .select('id', { count: 'exact', head: true })
        .eq('patient_id', v.patient_id)
        .in('status', ['completed', 'booked'])
        .is('deleted_at', null)
        .gte('starts_at', plan.value.started_at)
      remaining.value = Math.max(0, plan.value.total_visits - (count ?? 0))
    }

    const clinicHours = (clinic.data as { business_hours: BusinessHours | null } | null)?.business_hours ?? null
    const ownHours = (member.data as { business_hours: BusinessHours | null } | null)?.business_hours ?? null
    const practitionerHours = withDayHours(
      practitionerHoursAt(clinicId, clinicHours, ownHours, (links.data as { team_member_id: string; clinic_id: string; business_hours: BusinessHours | null }[] | null) ?? []),
      (days.data as { team_member_id: string; day: string; ranges: [string, string][] }[] | null) ?? [],
    )
    const configured = hasBusinessHoursConfigured(clinicHours) || hasBusinessHoursConfigured(practitionerHours)
    hours = { clinic: configured ? clinicHours : FALLBACK_HOURS, practitioner: configured ? practitionerHours : null }
    await propose(v, hours.clinic, hours.practitioner)
    loading.value = false
  }
  /** Proposes again from what the last load read: for a cadence chosen since. */
  async function repropose() {
    const v = opts.visit()
    if (!v || !hours) return
    loading.value = true
    await propose(v, hours.clinic, hours.practitioner)
    loading.value = false
  }

  async function propose(v: ProposalVisit, clinicHours: BusinessHours | null, practitionerHours: BusinessHours | null) {
    const today = clinicDateOf(new Date(), tz.value)
    const gap = opts.gapDays?.() ?? (plan.value ? carePlanGapDays(plan.value) : 7)
    let due = addDaysToDate(clinicDateOf(new Date(v.starts_at), tz.value), gap)
    if (due < today) due = today
    const from = startOfLocalDate(due, tz.value).toISOString()
    const to = startOfLocalDate(addDaysToDate(due, DAYS_AHEAD), tz.value).toISOString()
    // What the practitioner already has, and the closures for them or the whole clinic.
    const [visits, blocks] = await Promise.all([
      v.practitioner_id
        ? supabase.from('appointments').select('starts_at, ends_at').eq('practitioner_id', v.practitioner_id).neq('status', 'cancelled').is('deleted_at', null).lt('starts_at', to).gt('ends_at', from)
        : Promise.resolve({ data: [] as BookingBusyRange[], error: null }),
      supabase.from('availability_blocks').select('starts_at, ends_at, practitioner_id, room_id').eq('clinic_id', context.value!.clinicId!).lt('starts_at', to).gt('ends_at', from),
    ])
    const busy: BookingBusyRange[] = [
      ...((visits.data as BookingBusyRange[] | null) ?? []),
      ...((blocks.data as (BookingBusyRange & { practitioner_id: string | null; room_id: string | null })[] | null) ?? []).filter((b) => b.practitioner_id === v.practitioner_id || (b.practitioner_id === null && b.room_id === null)),
    ]
    const own = wallClock(new Date(v.starts_at), tz.value)
    const ownMin = own.hour * 60 + own.minute
    const minuteOf = (d: Date) => {
      const w = wallClock(d, tz.value)
      return w.hour * 60 + w.minute
    }
    const out: Date[] = []
    for (let i = 0; i < DAYS_AHEAD && out.length < MAX_PROPOSALS; i++) {
      const date = addDaysToDate(due, i)
      const free = staffDayTimes({ date, timeZone: tz.value, clinicHours, practitionerHours, durationMinutes: durationMin.value, busy }).filter((s) => s.state === 'free')
      if (!free.length) continue
      // Their usual time, or the nearest to it; then one from the other half
      // of the day (afternoon if that was the morning), for whoever cannot.
      const byNear = [...free].sort((a, b) => Math.abs(minuteOf(a.at) - ownMin) - Math.abs(minuteOf(b.at) - ownMin))
      const first = byNear[0]!.at
      out.push(first)
      const morning = minuteOf(first) < 14 * 60
      const other = byNear.find((s) => (minuteOf(s.at) < 14 * 60) !== morning)
      if (other && out.length < MAX_PROPOSALS) out.push(other.at)
    }
    proposals.value = out
  }

  /** Books the next visit at `start`. Returns its id, or why it failed. */
  async function book(start: Date): Promise<{ id: string | null; error: string | null }> {
    const v = opts.visit()
    const ctx = context.value
    if (!v || !ctx?.clinicId) return { id: null, error: t('Could not book the visit.', 'No se ha podido reservar la cita.') }
    const end = new Date(start.getTime() + durationMin.value * 60000)
    const { data, error } = await supabase
      .from('appointments')
      .insert({
        account_id: ctx.accountId,
        clinic_id: ctx.clinicId,
        patient_id: v.patient_id,
        practitioner_id: v.practitioner_id,
        room_id: v.room_id,
        appointment_type_id: carryType.value ? v.appointment_type_id : null,
        starts_at: start.toISOString(),
        ends_at: end.toISOString(),
        status: 'booked',
        source: 'staff',
      } as never)
      .select('id')
      .single()
    if (error || !data) return { id: null, error: error?.message ?? t('Could not book the visit.', 'No se ha podido reservar la cita.') }
    const appointmentId = (data as { id: string }).id
    authedFetch('/api/automations/fire', { method: 'POST', body: { triggerEvent: 'appointment.booked', patientId: v.patient_id, appointmentId } }).catch(() => {})
    if (!patientQuiet.value) authedFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId } }).catch(() => {})
    return { id: appointmentId, error: null }
  }

  return { loading, plan, planLabel, remaining, futures, proposals, carryType, durationMin, load, repropose, book }
}
