// The calendar's range in view, read: its appointments, its group classes, its
// blocked time and its bands, for the clinics on screen and the practitioner
// tab. Everything the page does once a range has landed -- the detail on each
// block, today's panels, the moved-away markers -- stays with the page and is
// handed the range through onLoaded.
//
// Relative imports, not ~/: composables/ is auto-imported by mobile/ too.
import { ref } from 'vue'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import { dataOrThrow } from '../utils/supabaseFailures'
import { addDays, startOfDay } from '../utils/localDates'
import { fetchByIds } from './useFetchAllRows'

/** The practitioner tab that shows the visits nobody is assigned to. */
export const CALENDAR_UNASSIGNED_PRACTITIONER = '__unassigned'
/** The practitioner tab that shows the whole clinic. */
export const CALENDAR_ALL_PRACTITIONERS = '__all'

// patients.pending_forms is a computed field (a SQL function on the patient
// row), so "has forms to complete" rides in this same read -- no request of
// its own per range, none per block.
export const CALENDAR_APPOINTMENT_SELECT =
  'id, patient_id, room_id, practitioner_id, appointment_type_id, starts_at, ends_at, status, checked_in_at, flow_with_practitioner_at, practitioner_by_flow, flow_checkout_at, rescheduled, confirmation_status, confirmation_sent_at, reminder_sent_at, reminder_claimed_at, same_day_info_sent_at, created_at, deleted_at, note, source, patients(first_name, last_name, sticky_note, photo_storage_path, pending_forms, red_flags, tags, date_of_birth), appointment_types(name, color, default_price_cents), team_members(full_name, color), class_session_id, clinic_id'

export interface CalendarAvailabilityBlock {
  id: string
  clinic_id?: string | null
  room_id: string | null
  practitioner_id: string | null
  starts_at: string
  ends_at: string
  note: string | null
  color: string | null
  series_id: string | null
  kind: string | null
  band?: boolean
}

export type PractitionerScope = { kind: 'all' } | { kind: 'unassigned' } | { kind: 'one'; id: string }

/** What the practitioner tab asks of a query: nothing, no practitioner, or one. */
export function practitionerScope(filter: string): PractitionerScope {
  if (filter === CALENDAR_UNASSIGNED_PRACTITIONER) return { kind: 'unassigned' }
  if (!filter || filter === CALENDAR_ALL_PRACTITIONERS) return { kind: 'all' }
  return { kind: 'one', id: filter }
}

/** The stretch a grid view reads: its day, or its week from weekStart. */
export function calendarRangeBounds(view: string, anchor: Date, weekStart: Date): { start: Date; end: Date } {
  const start = view === 'day' ? startOfDay(anchor) : weekStart
  return { start, end: addDays(start, view === 'day' ? 1 : 7) }
}

export interface LoadedRange {
  token: number
  appointmentIds: string[]
  patientIds: string[]
  start: Date
  end: Date
}

export interface CalendarRangeOptions<A> {
  supabase: SupabaseClient<Database>
  /** The clinic the page is on; none means nothing to read. */
  clinicId: () => string | null | undefined
  /** One clinic, or every clinic of «Todas las clínicas». */
  clinicIds: () => string[]
  bounds: () => { start: Date; end: Date }
  practitioner: () => string
  /** Types seen by whoever is on duty here («Sala abierta»): they are on every
   *  practitioner's tab, being nobody's until somebody attends them. */
  dutyTypeIds?: () => string[]
  /** A block being dragged into the next week keeps the grid drawn while it loads. */
  holdsGrid?: () => boolean
  /** The rows as they will be shown; the page puts back a block mid-drag. */
  keepRows?: (rows: A[]) => A[]
  onNoClinic?: () => void
  onLoaded?: (range: LoadedRange) => void
}

/** The bands of those clinics that touch the range; the web's calendar and the app's agenda read them here. */
export function readCalendarBands(supabase: SupabaseClient<Database>, clinicIds: string[], from: string, to: string) {
  const query = supabase.from('calendar_bands').select('id, clinic_id, room_id, practitioner_id, starts_at, ends_at, note, color, series_id')
  return (clinicIds.length === 1 ? query.eq('clinic_id', clinicIds[0]) : query.in('clinic_id', clinicIds)).lt('starts_at', to).gt('ends_at', from).order('starts_at')
}

export function useCalendarRange<A extends { id: string; patient_id: string }, C>(options: CalendarRangeOptions<A>) {
  const { supabase } = options
  const appointments = ref<A[]>([])
  const classSessions = ref<C[]>([])
  const availabilityBlocks = ref<CalendarAvailabilityBlock[]>([])
  // "Franjas" (calendar_bands): named, coloured stretches painted behind the
  // visits, PracticeHub's availability. They block nothing -- clicks on them
  // book as on any empty slot -- and only their name opens them to edit.
  const calendarBands = ref<CalendarAvailabilityBlock[]>([])
  const loading = ref(true)
  // The range in view could not be read. `loading` stays true with it, so the
  // grid keeps its placeholders and its columns stay unclickable: an empty week
  // drawn over a failed read invites booking on top of visits that are there.
  // What used to say so was nothing -- the skeleton simply never resolved.
  const rangeFailed = ref(false)

  // The practitioner tab, asked of a query: their visits, and with «Sala
  // abierta» those of whoever is on duty.
  interface TabQuery<Q> { or: (f: string) => Q; eq: (c: string, v: string) => Q; is: (c: string, v: null) => Q }
  function onTab<Q>(q: Q): Q {
    const query = q as TabQuery<Q>
    const scope = practitionerScope(options.practitioner())
    const duty = options.dutyTypeIds?.() ?? []
    if (scope.kind === 'unassigned') return query.is('practitioner_id', null)
    if (scope.kind !== 'one') return q
    return duty.length ? query.or(`practitioner_id.eq.${scope.id},appointment_type_id.in.(${duty.join(',')})`) : query.eq('practitioner_id', scope.id)
  }

  // Bumped on every load, so a slow response for a range the user has already
  // navigated away from cannot land on top of the current one.
  let loadToken = 0
  const isLatest = (token: number) => token === loadToken

  // `keepClasses` is for the reload after a write to an appointment: the class
  // sessions themselves only change through the class panels, which reload the
  // whole range, so that reload leaves them as they are and saves the request
  // -- provided the ones held are this range's (classesKey): a reload that
  // overtakes a navigation still in flight voids its answer, classes included.
  let classesKey = ''

  // `silent` reloads without the skeleton: after a step in the open panel the
  // grid should update in place, not blink.
  async function loadAppointments(silent = false, keepClasses = false) {
    if (!options.clinicId()) {
      appointments.value = []
      rangeFailed.value = false
      loading.value = false // or "No clinic selected" sits behind the skeleton
      options.onNoClinic?.()
      return
    }
    if (options.holdsGrid?.()) silent = true
    if (!silent) loading.value = true
    const { start, end } = options.bounds()

    const token = ++loadToken
    const clinicIds = options.clinicIds()
    const scope = practitionerScope(options.practitioner())
    const rangeClassesKey = `${clinicIds.join(',')}|${start.toISOString()}|${end.toISOString()}|${options.practitioner()}`
    const reuseClasses = keepClasses && classesKey === rangeClassesKey
    let query = supabase.from('appointments').select(CALENDAR_APPOINTMENT_SELECT)
    query = clinicIds.length === 1 ? query.eq('clinic_id', clinicIds[0]) : query.in('clinic_id', clinicIds)
    query = query.gte('starts_at', start.toISOString()).lt('starts_at', end.toISOString()).order('starts_at')
    query = onTab(query)
    // The group classes on in the range, drawn as one block each (classBlocks).
    let classQuery = supabase
      .from('class_sessions')
      .select('id, clinic_id, room_id, practitioner_id, appointment_type_id, starts_at, ends_at, capacity, appointment_types(name, color), team_members!class_sessions_practitioner_id_fkey(full_name, color)')
    classQuery = clinicIds.length === 1 ? classQuery.eq('clinic_id', clinicIds[0]) : classQuery.in('clinic_id', clinicIds)
    classQuery = classQuery.is('cancelled_at', null).gte('starts_at', start.toISOString()).lt('starts_at', end.toISOString())
    if (scope.kind === 'unassigned') classQuery = classQuery.is('practitioner_id', null)
    else if (scope.kind === 'one') classQuery = classQuery.eq('practitioner_id', scope.id)
    // A failed read never draws an empty week over the one on screen
    // (utils/supabaseFailures.ts reports it and the layout's toast says so).
    // A reload after a write leaves the grid as it was; a range being opened
    // stays on its placeholders and says it failed, with a retry (rangeFailed).
    let data: unknown
    let sessions: unknown
    try {
      ;[data, sessions] = await Promise.all([query.then(dataOrThrow), reuseClasses ? classSessions.value : classQuery.then(dataOrThrow)])
    } catch (e) {
      if (token !== loadToken) return
      if (!silent) rangeFailed.value = true
      console.error('calendar: appointments failed', e)
      return
    }
    if (token !== loadToken) return
    rangeFailed.value = false

    classSessions.value = (sessions as C[] | null) ?? []
    classesKey = rangeClassesKey
    const rows = (data as A[] | null) ?? []
    appointments.value = options.keepRows ? options.keepRows(rows) : rows
    loading.value = false
    options.onLoaded?.({
      token,
      appointmentIds: appointments.value.map((a) => a.id),
      patientIds: [...new Set(appointments.value.map((a) => a.patient_id))],
      start,
      end,
    })
  }

  /** Visits by id, under the same clinics and practitioner tab as the range. */
  function fetchAppointmentsByIds(ids: string[]): Promise<A[]> {
    return fetchByIds(ids, (chunk) => {
      const clinicIds = options.clinicIds()
      let q = supabase.from('appointments').select(CALENDAR_APPOINTMENT_SELECT)
      q = (clinicIds.length === 1 ? q.eq('clinic_id', clinicIds[0]) : q.in('clinic_id', clinicIds)).in('id', chunk)
      return onTab(q)
    }) as unknown as Promise<A[]>
  }

  // Its own counter, not loadToken: blocks reload alone after a block is
  // saved, and that must not void an appointments load still in flight.
  let blocksToken = 0
  async function loadAvailabilityBlocks() {
    const token = ++blocksToken
    if (!options.clinicId()) {
      availabilityBlocks.value = []
      calendarBands.value = []
      return
    }
    const { start, end } = options.bounds()
    const clinicIds = options.clinicIds()
    const blocksQuery = supabase.from('availability_blocks').select('id, clinic_id, room_id, practitioner_id, starts_at, ends_at, note, color, series_id, kind')
    const [{ data, error }, bands] = await Promise.all([
      (clinicIds.length === 1 ? blocksQuery.eq('clinic_id', clinicIds[0]) : blocksQuery.in('clinic_id', clinicIds))
        .lt('starts_at', end.toISOString())
        .gt('ends_at', start.toISOString())
        .order('starts_at'),
      readCalendarBands(supabase, clinicIds, start.toISOString(), end.toISOString()),
    ])
    if (error) throw error
    if (token !== blocksToken) return
    availabilityBlocks.value = data ?? []
    // A band that cannot be read is a background missing, not a broken diary.
    calendarBands.value = (bands.data ?? []).map((b) => ({ ...b, kind: null, band: true }))
  }

  return {
    appointments,
    classSessions,
    availabilityBlocks,
    calendarBands,
    loading,
    rangeFailed,
    isLatest,
    loadAppointments,
    loadAvailabilityBlocks,
    fetchAppointmentsByIds,
  }
}
