import type { BusinessHours } from '../../utils/businessHours'
import type { BookingBusyRange } from '../../utils/bookingSlots'
import { carePlanCadenceLabel, carePlanGapDays, planVisitsPerPeriod } from '../../utils/carePlanCadence'
import { seriesStartsInZone } from '../../utils/repeatSeries'
import { shortPatientName } from '../../utils/appointmentBlock'
import { bookingWindowsFor, staffDayTimes } from '../../utils/bookingSlots'
import { everyRoomTaken, nextVisitRoom, type NextVisitRoomChoice, type RoomBusyRow } from '../../utils/nextVisitRoom'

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
export interface NextWho { id: string; full_name: string }
/** «Cualquiera»: every practitioner's free times together (canvas CtDChVYB…, B). */
export const ANY_PRACTITIONER = 'any'
/** «De turno»: nobody by name, for a type seen by whoever is on duty («Sala abierta»). */
export const ON_DUTY_NOW = 'duty'
type Hours = { clinic: BusinessHours | null; practitioner: BusinessHours | null }
type LinkRow = { team_member_id: string; clinic_id: string; business_hours: BusinessHours | null }
type DayRow = { team_member_id: string; day: string; ranges: [string, string][] }

// Staff booking treats "no hours set anywhere" as no restriction (BookVisitSheet).
const FALLBACK_DAY: [string, string][] = [['08:00', '20:00']]
const FALLBACK_HOURS: BusinessHours = { mon: FALLBACK_DAY, tue: FALLBACK_DAY, wed: FALLBACK_DAY, thu: FALLBACK_DAY, fri: FALLBACK_DAY, sat: FALLBACK_DAY, sun: [] }
// First visits and reports are one-offs: the next visit is not another of them.
const ONE_OFF_STAGES = ['first_visit', 'first_visit_offer', 'report']
const DAYS_AHEAD = 21
const MAX_PROPOSALS = 6
// The rest of a plan is capped as the web's create panel caps a care-plan series.
const MAX_SERIES = 26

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

  // Who the next visit is with (14 Dec 2026, canvas CtDChVYB… option B): the
  // practitioner of this visit to start with, another one, or «Cualquiera» --
  // everyone's free times together, each saying whose it is (`proposalWho`).
  // The web's checkout has the same tabs (components/calendar/CheckoutDialog).
  const team = ref<NextWho[]>([])
  // The next visit is of a type on duty: its own first tab, its times from the
  // places the location has (get_open_room_calendar), not one person's diary.
  const onDuty = useOnDuty(supabase, () => context.value?.accountId)
  const nextOnDuty = ref(false)
  async function dutyStarts(from: string, to: string): Promise<{ at: Date; left: number }[]> {
    const typeId = opts.visit()?.appointment_type_id
    const clinicId = context.value?.clinicId
    if (!typeId || !clinicId) return []
    const { rows } = await readEveryPage((a, b) =>
      supabase.rpc('get_open_room_calendar', { p_clinic_id: clinicId, p_from: from, p_to: to }).order('starts_at').order('appointment_type_id').range(a, b),
    )
    return (rows as { appointment_type_id: string; starts_at: string; places: number; taken: number }[])
      .filter((r) => r.appointment_type_id === typeId && Date.parse(r.starts_at) > Date.now())
      .map((r) => ({ at: new Date(r.starts_at), left: r.places - r.taken }))
  }
  const who = ref<string>(ANY_PRACTITIONER)
  /** Whose each proposed time is: its ms to the practitioners free then. */
  const proposalWho = ref<Map<number, string[]>>(new Map())
  /** The practitioner a time is with when nobody chose one: this tab's, else this visit's. */
  const whoNow = computed(() => (who.value === ON_DUTY_NOW ? null : who.value === ANY_PRACTITIONER ? (opts.visit()?.practitioner_id ?? null) : who.value))

  // Which room each next visit goes in (canvas CtDChVYB…, «Sala de la
  // próxima cita», B; utils/nextVisitRoom): today's with today's
  // practitioner, the one another works in that day or uses most, else the
  // first free. A time with every room taken is not offered. `seen` keeps
  // everything read, so a time picked from any day read can say its room.
  const rooms = ref<{ id: string; name: string }[]>([])
  const seen = new Map<string, RoomBusyRow>()
  const seenVersion = ref(0)
  function remember(rows: RoomBusyRow[]) {
    for (const r of rows) seen.set(`${r.start}|${r.end}|${r.who}|${r.room}`, r)
    seenVersion.value++
  }
  /** This clinic's bookings and room closures between `from` and `to`. */
  async function readRoomRows(from: string, to: string): Promise<RoomBusyRow[]> {
    const clinicId = context.value?.clinicId
    if (!clinicId || !rooms.value.length) return []
    const [visits, closures] = await Promise.all([
      supabase.from('appointments').select('starts_at, ends_at, practitioner_id, room_id').eq('clinic_id', clinicId).neq('status', 'cancelled').is('deleted_at', null).lt('starts_at', to).gt('ends_at', from),
      supabase.from('availability_blocks').select('starts_at, ends_at, room_id').eq('clinic_id', clinicId).is('practitioner_id', null).not('room_id', 'is', null).lt('starts_at', to).gt('ends_at', from),
    ])
    const rows: RoomBusyRow[] = [
      ...((visits.data as { starts_at: string; ends_at: string; practitioner_id: string | null; room_id: string | null }[] | null) ?? []).map((r) => ({ start: Date.parse(r.starts_at), end: Date.parse(r.ends_at), who: r.practitioner_id, room: r.room_id })),
      ...((closures.data as { starts_at: string; ends_at: string; room_id: string | null }[] | null) ?? []).map((r) => ({ start: Date.parse(r.starts_at), end: Date.parse(r.ends_at), who: null, room: r.room_id })),
    ]
    remember(rows)
    return rows
  }
  /** When every room is taken at once, as busy ranges for staffDayTimes. */
  function noRoomLeft(rows: RoomBusyRow[]): BookingBusyRange[] {
    return everyRoomTaken(rooms.value.map((r) => r.id), rows).map((r) => ({ starts_at: new Date(r.start).toISOString(), ends_at: new Date(r.end).toISOString() }))
  }
  /** The room a next visit at `at` with `pid` goes in, from what has been read. */
  function roomFor(at: Date, pid: string | null): NextVisitRoomChoice {
    void seenVersion.value
    const v = opts.visit()
    const start = at.getTime()
    return nextVisitRoom({
      roomIds: rooms.value.map((r) => r.id),
      rows: [...seen.values()],
      start,
      end: start + durationMin.value * 60000,
      who: pid,
      todayWho: v?.practitioner_id ?? null,
      todayRoomId: v?.room_id ?? null,
      dayOf: (ms) => clinicDateOf(new Date(ms), tz.value),
    })
  }

  // What the last load read, so the times can be proposed again for another
  // cadence or another practitioner without reading everything again.
  let read: { clinicHours: BusinessHours | null; members: { id: string; business_hours: BusinessHours | null }[]; links: LinkRow[]; days: DayRow[] } | null = null
  // The hours of whoever the tab is on (this visit's practitioner under «Cualquiera»).
  let hours: Hours | null = null
  function hoursFor(pid: string | null): Hours | null {
    const clinicId = context.value?.clinicId
    if (!read || !clinicId) return null
    const own = pid ? (read.members.find((m) => m.id === pid)?.business_hours ?? null) : null
    const practitionerHours = pid
      ? withDayHours(practitionerHoursAt(clinicId, read.clinicHours, own, read.links.filter((l) => l.team_member_id === pid)), read.days.filter((d) => d.team_member_id === pid))
      : null
    const configured = hasBusinessHoursConfigured(read.clinicHours) || hasBusinessHoursConfigured(practitionerHours)
    return { clinic: configured ? read.clinicHours : FALLBACK_HOURS, practitioner: configured ? practitionerHours : null }
  }
  async function load() {
    const v = opts.visit()
    const clinicId = context.value?.clinicId
    if (!v || !clinicId) return
    loading.value = true
    const after = new Date(Math.max(Date.now(), Date.parse(v.ends_at))).toISOString()
    const none = Promise.resolve({ data: null, error: null })
    const [type, plans, future, clinic, members, links, days, patient, clinicRooms] = await Promise.all([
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
      // Every practitioner, for the tabs: the next visit can be with someone else.
      supabase.from('team_members').select('id, full_name, business_hours').is('deleted_at', null).eq('is_practitioner', true).order('full_name'),
      supabase.from('team_member_clinics').select('team_member_id, clinic_id, business_hours'),
      supabase.from('shift_days').select('team_member_id, day, ranges, like_weekday').gte('day', clinicToday(tz.value)),
      supabase.from('patients').select('is_minor, do_not_contact').eq('id', v.patient_id).maybeSingle(),
      // In the calendar's order, as online booking picks a free one.
      supabase.from('calendar_resources').select('id, name').eq('clinic_id', clinicId).order('name'),
    ])
    rooms.value = (clinicRooms.data as { id: string; name: string }[] | null) ?? []
    // The last four weeks here: the room each practitioner usually takes.
    if (rooms.value.length) await readRoomRows(new Date(Date.now() - 28 * 86400000).toISOString(), new Date().toISOString())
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

    const memberRows = (members.data as { id: string; full_name: string; business_hours: BusinessHours | null }[] | null) ?? []
    const linkRows = (links.data as LinkRow[] | null) ?? []
    read = {
      clinicHours: (clinic.data as { business_hours: BusinessHours | null } | null)?.business_hours ?? null,
      members: memberRows,
      links: linkRows,
      days: (days.data as DayRow[] | null) ?? [],
    }
    // Who works here: linked to this clinic, or to none (they work at all of
    // them). This visit's practitioner first, as the tab the sheet opens on.
    const here = memberRows.filter((m) => m.id === v.practitioner_id || linkRows.some((l) => l.team_member_id === m.id && l.clinic_id === clinicId) || !linkRows.some((l) => l.team_member_id === m.id))
    team.value = [...here.filter((m) => m.id === v.practitioner_id), ...here.filter((m) => m.id !== v.practitioner_id)].map((m) => ({ id: m.id, full_name: m.full_name }))
    await onDuty.ensure()
    nextOnDuty.value = carryType.value && onDuty.isDuty(clinicId, v.appointment_type_id)
    who.value = nextOnDuty.value ? ON_DUTY_NOW : (v.practitioner_id ?? ANY_PRACTITIONER)
    hours = hoursFor(whoNow.value)
    await propose(v)
    loading.value = false
  }
  /** Proposes again from what the last load read: for a cadence chosen since. */
  async function repropose() {
    const v = opts.visit()
    if (!v || !hours) return
    loading.value = true
    await propose(v)
    loading.value = false
  }
  /** Another tab: one practitioner's times, or everyone's («Cualquiera»). */
  async function setWho(id: string) {
    if (id === who.value || !read) return
    who.value = id
    hours = hoursFor(whoNow.value)
    await repropose()
  }

  // Only the latest proposal lands: tapping two tabs quickly must not leave
  // the first one's times under the second one's name.
  let proposing = 0
  async function propose(v: ProposalVisit) {
    const run = ++proposing
    const today = clinicDateOf(new Date(), tz.value)
    const gap = opts.gapDays?.() ?? (plan.value ? carePlanGapDays(plan.value) : 7)
    let due = addDaysToDate(clinicDateOf(new Date(v.starts_at), tz.value), gap)
    if (due < today) due = today
    const from = startOfLocalDate(due, tz.value).toISOString()
    const to = startOfLocalDate(addDaysToDate(due, DAYS_AHEAD), tz.value).toISOString()
    const duty = who.value === ON_DUTY_NOW ? (await dutyStarts(from, to)).filter((s) => s.left > 0) : null
    const people = duty ? [] : who.value === ANY_PRACTITIONER ? team.value.map((m) => m.id) : [whoNow.value]
    const [byPerson, roomRows] = await Promise.all([
      Promise.all(people.map(async (pid) => ({ pid, hours: hoursFor(pid), busy: await busyBetween(v, from, to, pid) }))),
      readRoomRows(from, to),
    ])
    const noRoom = noRoomLeft(roomRows)
    for (const p of byPerson) p.busy.push(...noRoom)
    if (run !== proposing) return
    const own = wallClock(new Date(v.starts_at), tz.value)
    const ownMin = own.hour * 60 + own.minute
    const minuteOf = (d: Date) => {
      const w = wallClock(d, tz.value)
      return w.hour * 60 + w.minute
    }
    const out: Date[] = []
    const whose = new Map<number, string[]>()
    for (let i = 0; i < DAYS_AHEAD && out.length < MAX_PROPOSALS; i++) {
      const date = addDaysToDate(due, i)
      // Each time once, with everyone free then.
      const free: { at: Date }[] = duty ? duty.filter((s) => clinicDateOf(s.at, tz.value) === date) : []
      for (const p of byPerson) {
        if (!p.hours) continue
        for (const s of staffDayTimes({ date, timeZone: tz.value, clinicHours: p.hours.clinic, practitionerHours: p.hours.practitioner, durationMinutes: durationMin.value, busy: p.busy })) {
          if (s.state !== 'free') continue
          const ms = s.at.getTime()
          const ids = whose.get(ms)
          if (ids) {
            if (p.pid && !ids.includes(p.pid)) ids.push(p.pid)
            continue
          }
          whose.set(ms, p.pid ? [p.pid] : [])
          free.push({ at: s.at })
        }
      }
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
    proposalWho.value = new Map(out.map((d) => [d.getTime(), whose.get(d.getTime()) ?? []]))
    proposals.value = out
  }

  // What the practitioner already has, and the closures for them or the whole
  // clinic. `pid`: whose; the tab's practitioner when not given.
  async function busyBetween(v: ProposalVisit, from: string, to: string, pid: string | null = whoNow.value): Promise<BookingBusyRange[]> {
    const [visits, blocks] = await Promise.all([
      pid
        ? supabase.from('appointments').select('starts_at, ends_at').eq('practitioner_id', pid).neq('status', 'cancelled').is('deleted_at', null).lt('starts_at', to).gt('ends_at', from)
        : Promise.resolve({ data: [] as BookingBusyRange[], error: null }),
      supabase.from('availability_blocks').select('starts_at, ends_at, practitioner_id, room_id').eq('clinic_id', context.value!.clinicId!).lt('starts_at', to).gt('ends_at', from),
    ])
    return [
      ...((visits.data as BookingBusyRange[] | null) ?? []),
      ...((blocks.data as (BookingBusyRange & { practitioner_id: string | null; room_id: string | null })[] | null) ?? []).filter((b) => b.practitioner_id === pid || (b.practitioner_id === null && b.room_id === null)),
    ]
  }

  /**
   * "Reservar el resto del plan" (8 Dec 2026): the plan's visits still
   * unbooked, from `first` on the plan's cadence at the same time of day --
   * the dates the web's create panel books for "repeat as the care plan"
   * (utils/repeatSeries). A date that is taken or outside their hours moves
   * to the free time nearest it that day; a day with none is left out.
   */
  async function planSeries(first: Date): Promise<Date[]> {
    const v = opts.visit()
    const p = plan.value
    if (!v || !p || !remaining.value || !hours) return []
    const count = Math.min(remaining.value, MAX_SERIES)
    const starts = seriesStartsInZone(first, { unit: p.frequency_unit === 'month' ? 'month' : 'week', every: p.frequency_value, perPeriod: planVisitsPerPeriod(p), count }, tz.value)
    const last = starts[starts.length - 1] ?? first
    const from = startOfLocalDate(clinicDateOf(first, tz.value), tz.value).toISOString()
    const to = startOfLocalDate(addDaysToDate(clinicDateOf(last, tz.value), 1), tz.value).toISOString()
    if (who.value === ON_DUTY_NOW) {
      const open = (await dutyStarts(from, to)).filter((x) => x.left > 0)
      const near = starts.map((s) => {
        const day = open.filter((x) => clinicDateOf(x.at, tz.value) === clinicDateOf(s, tz.value))
        return day.sort((a, b) => Math.abs(a.at.getTime() - s.getTime()) - Math.abs(b.at.getTime() - s.getTime()))[0]?.at
      })
      return [...new Map(near.filter((x): x is Date => !!x).map((x) => [x.getTime(), x])).values()]
    }
    const [own, roomRows] = await Promise.all([busyBetween(v, from, to), readRoomRows(from, to)])
    const busy = [...own, ...noRoomLeft(roomRows)]
    const out: Date[] = []
    for (const s of starts) {
      const taken = out.map((d) => ({ starts_at: d.toISOString(), ends_at: new Date(d.getTime() + durationMin.value * 60000).toISOString() }))
      const free = staffDayTimes({ date: clinicDateOf(s, tz.value), timeZone: tz.value, clinicHours: hours.clinic, practitionerHours: hours.practitioner, durationMinutes: durationMin.value, busy: [...busy, ...taken], extra: [s] }).filter((x) => x.state === 'free')
      const nearest = [...free].sort((a, b) => Math.abs(a.at.getTime() - s.getTime()) - Math.abs(b.at.getTime() - s.getTime()))[0]
      if (nearest) out.push(nearest.at)
    }
    return out
  }

  /**
   * One day of the practitioner's diary for the sheet's own agenda (canvas
   * C3): every time of the day, free or not, and who is booked when -- so a
   * maintenance visit can go right after that morning's adjustments.
   */
  async function dayAgenda(date: string): Promise<{ times: { at: Date; state: 'free' | 'busy' | 'closed' }[]; visits: { start: number; end: number; label: string }[] } | null> {
    const v = opts.visit()
    if (!v || !hours) return null
    const from = startOfLocalDate(date, tz.value).toISOString()
    const to = startOfLocalDate(addDaysToDate(date, 1), tz.value).toISOString()
    if (who.value === ON_DUTY_NOW) return { times: (await dutyStarts(from, to)).map((s) => ({ at: s.at, state: s.left > 0 ? ('free' as const) : ('busy' as const) })), visits: [] }
    const [busy, booked, roomRows] = await Promise.all([
      busyBetween(v, from, to),
      whoNow.value
        ? supabase
            .from('appointments')
            .select('starts_at, ends_at, patients(first_name, last_name), appointment_types(name)')
            .eq('practitioner_id', whoNow.value)
            .neq('status', 'cancelled')
            .is('deleted_at', null)
            .lt('starts_at', to)
            .gt('ends_at', from)
            .order('starts_at')
        : Promise.resolve({ data: [] }),
      readRoomRows(from, to),
    ])
    type Row = { starts_at: string; ends_at: string; patients: { first_name: string; last_name: string | null } | null; appointment_types: { name: string | null } | null }
    const visits = ((booked.data as Row[] | null) ?? []).map((r) => ({
      start: Date.parse(r.starts_at),
      end: Date.parse(r.ends_at),
      label: [r.appointment_types?.name, r.patients ? shortPatientName(r.patients.first_name, r.patients.last_name) : null].filter(Boolean).join(' · '),
    }))
    // Visits do not grey a time out (BookVisitSheet: most clinics see several
    // patients an hour); they are drawn beside it instead. Blocks do.
    const blocksOnly = busy.filter((b) => !visits.some((x) => x.start === Date.parse(b.starts_at) && x.end === Date.parse(b.ends_at)))
    const times = staffDayTimes({ date, timeZone: tz.value, clinicHours: hours.clinic, practitionerHours: hours.practitioner, durationMinutes: durationMin.value, busy: [...blocksOnly, ...noRoomLeft(roomRows)] })
    return { times, visits }
  }
  /** Whether the practitioner works on `date` at all. */
  function worksOn(date: string): boolean {
    if (!hours) return true
    return bookingWindowsFor(date, hours.clinic, hours.practitioner).length > 0
  }

  /** Books the next visit at `start`. Returns its id, or why it failed. */
  // `roomId`: the room it goes in; not given, the one roomFor finds.
  async function book(start: Date, o: { confirm?: boolean; practitionerId?: string | null; roomId?: string | null } = {}): Promise<{ id: string | null; error: string | null }> {
    const v = opts.visit()
    const ctx = context.value
    if (!v || !ctx?.clinicId) return { id: null, error: t('Could not book the visit.', 'No se ha podido reservar la cita.') }
    const end = new Date(start.getTime() + durationMin.value * 60000)
    const practitionerId = o.practitionerId !== undefined ? o.practitionerId : v.practitioner_id
    const roomId = o.roomId !== undefined ? o.roomId : rooms.value.length ? roomFor(start, practitionerId).roomId : v.room_id
    const { data, error } = await supabase
      .from('appointments')
      .insert({
        account_id: ctx.accountId,
        clinic_id: ctx.clinicId,
        patient_id: v.patient_id,
        practitioner_id: practitionerId,
        room_id: roomId,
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
    // Taken now: the next one of a series does not go in the same room at the same time.
    remember([{ start: start.getTime(), end: end.getTime(), who: practitionerId, room: roomId }])
    authedFetch('/api/automations/fire', { method: 'POST', body: { triggerEvent: 'appointment.booked', patientId: v.patient_id, appointmentId } }).catch(() => {})
    if (o.confirm !== false && !patientQuiet.value) authedFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId } }).catch(() => {})
    return { id: appointmentId, error: null }
  }

  /**
   * Several at once (more than one time picked, or the rest of the plan):
   * each booked as `book` books one, and ONE confirmation for them all --
   * the first visit and the list of dates, as the web sends a series
   * (send-series-confirmation) -- not a WhatsApp per visit.
   */
  async function bookMany(starts: Date[], whoOf: (at: Date) => string | null = () => whoNow.value, roomOf: (at: Date) => string | null | undefined = () => undefined): Promise<{ booked: Date[]; error: string | null }> {
    // The rest of a plan reaches weeks nobody looked at: read them first, so
    // each visit finds a room that is free then.
    const sorted = [...starts].sort((a, b) => a.getTime() - b.getTime())
    if (rooms.value.length && sorted.length && sorted.some((s) => roomOf(s) === undefined)) {
      const first = clinicDateOf(sorted[0]!, tz.value)
      const last = clinicDateOf(sorted[sorted.length - 1]!, tz.value)
      await readRoomRows(startOfLocalDate(addDaysToDate(first, -14), tz.value).toISOString(), startOfLocalDate(addDaysToDate(last, 1), tz.value).toISOString())
    }
    const booked: Date[] = []
    const ids: string[] = []
    let error: string | null = null
    for (const s of sorted) {
      const res = await book(s, { confirm: false, practitionerId: whoOf(s), roomId: roomOf(s) })
      if (res.error || !res.id) {
        error = res.error
        break
      }
      booked.push(s)
      ids.push(res.id)
    }
    if (!patientQuiet.value && ids.length === 1) authedFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId: ids[0] } }).catch(() => {})
    if (!patientQuiet.value && ids.length > 1) authedFetch('/api/appointments/send-series-confirmation', { method: 'POST', body: { appointmentIds: ids } }).catch(() => {})
    return { booked, error }
  }

  return { loading, plan, planLabel, remaining, futures, proposals, proposalWho, team, who, whoNow, nextOnDuty, setWho, rooms, roomFor, carryType, durationMin, load, repropose, book, bookMany, planSeries, busyBetween, dayAgenda, worksOn }
}
