import { describe, expect, it, vi } from 'vitest'
import { calendarRangeBounds, practitionerScope, useCalendarRange, type LoadedRange } from '../../composables/useCalendarRange'

// Reading the calendar's range in view (composables/useCalendarRange).

type Result = { data: unknown; error: { message: string } | null }

// A stand-in for supabase-js: every filter is recorded and returns the same
// query, and awaiting it answers with what the test set for that table.
function fakeSupabase(answers: Record<string, () => Result | Promise<Result>>) {
  const calls: { table: string; method: string; args: unknown[] }[] = []
  const supabase = {
    from(table: string) {
      const query: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'in', 'is', 'gte', 'lt', 'gt', 'order']) {
        query[method] = (...args: unknown[]) => {
          calls.push({ table, method, args })
          return query
        }
      }
      // supabase-js only sends a query when it is awaited.
      query.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => {
        calls.push({ table, method: 'then', args: [] })
        return Promise.resolve(answers[table]?.() ?? { data: [], error: null }).then(resolve, reject)
      }
      return query
    },
  }
  return { supabase: supabase as never, calls, sentCount: (table: string) => calls.filter((c) => c.table === table && c.method === 'then').length }
}

function setup(answers: Record<string, () => Result | Promise<Result>>, overrides: Partial<Parameters<typeof useCalendarRange>[0]> = {}) {
  const fake = fakeSupabase(answers)
  const loaded: LoadedRange[] = []
  const range = useCalendarRange<{ id: string; patient_id: string }, { id: string }>({
    supabase: fake.supabase,
    clinicId: () => 'clinic-a',
    clinicIds: () => ['clinic-a'],
    bounds: () => ({ start: new Date('2026-12-14T00:00:00Z'), end: new Date('2026-12-21T00:00:00Z') }),
    practitioner: () => '__all',
    onLoaded: (r) => loaded.push(r),
    ...overrides,
  })
  return { ...fake, range, loaded }
}

describe('the practitioner tab', () => {
  it('asks for everyone, nobody, or one practitioner', () => {
    expect(practitionerScope('__all')).toEqual({ kind: 'all' })
    expect(practitionerScope('')).toEqual({ kind: 'all' })
    expect(practitionerScope('__unassigned')).toEqual({ kind: 'unassigned' })
    expect(practitionerScope('pr-1')).toEqual({ kind: 'one', id: 'pr-1' })
  })
})

describe('the stretch a view reads', () => {
  it('is the day for the day view and seven days from the week start otherwise', () => {
    const anchor = new Date(2026, 11, 16, 15, 30)
    const weekStart = new Date(2026, 11, 14)
    expect(calendarRangeBounds('day', anchor, weekStart)).toEqual({ start: new Date(2026, 11, 16), end: new Date(2026, 11, 17) })
    expect(calendarRangeBounds('workweek', anchor, weekStart)).toEqual({ start: weekStart, end: new Date(2026, 11, 21) })
  })
})

describe('loading the range', () => {
  it('draws the visits and hands the page their ids and patients once', async () => {
    const { range, loaded } = setup({
      appointments: () => ({ data: [{ id: 'a1', patient_id: 'p1' }, { id: 'a2', patient_id: 'p1' }, { id: 'a3', patient_id: 'p2' }], error: null }),
      class_sessions: () => ({ data: [{ id: 'c1' }], error: null }),
    })
    expect(range.loading.value).toBe(true)
    await range.loadAppointments()
    expect(range.loading.value).toBe(false)
    expect(range.appointments.value.map((a) => a.id)).toEqual(['a1', 'a2', 'a3'])
    expect(range.classSessions.value).toEqual([{ id: 'c1' }])
    expect(loaded).toHaveLength(1)
    expect(loaded[0].appointmentIds).toEqual(['a1', 'a2', 'a3'])
    expect(loaded[0].patientIds).toEqual(['p1', 'p2'])
    expect(range.isLatest(loaded[0].token)).toBe(true)
  })

  it('filters by one clinic with eq, several with in, and by the practitioner tab', async () => {
    const one = setup({}, { practitioner: () => 'pr-1' })
    await one.range.loadAppointments()
    const appt = one.calls.filter((c) => c.table === 'appointments')
    expect(appt).toContainEqual({ table: 'appointments', method: 'eq', args: ['clinic_id', 'clinic-a'] })
    expect(appt).toContainEqual({ table: 'appointments', method: 'eq', args: ['practitioner_id', 'pr-1'] })

    const several = setup({}, { clinicIds: () => ['clinic-a', 'clinic-b'], practitioner: () => '__unassigned' })
    await several.range.loadAppointments()
    const classes = several.calls.filter((c) => c.table === 'class_sessions')
    expect(classes).toContainEqual({ table: 'class_sessions', method: 'in', args: ['clinic_id', ['clinic-a', 'clinic-b']] })
    expect(classes).toContainEqual({ table: 'class_sessions', method: 'is', args: ['practitioner_id', null] })
  })

  it('drops the answer for a range the page has already left', async () => {
    let releaseFirst!: (r: Result) => void
    let call = 0
    const { range, loaded } = setup({
      appointments: () => (++call === 1 ? new Promise<Result>((r) => (releaseFirst = r)) : { data: [{ id: 'new', patient_id: 'p' }], error: null }),
    })
    const first = range.loadAppointments()
    await range.loadAppointments()
    releaseFirst({ data: [{ id: 'old', patient_id: 'p' }], error: null })
    await first
    expect(range.appointments.value.map((a) => a.id)).toEqual(['new'])
    expect(loaded).toHaveLength(1)
  })

  it('stays on its placeholders and says so when a range being opened fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { range, loaded } = setup({ appointments: () => ({ data: null, error: { message: 'down' } }) })
    await range.loadAppointments()
    expect(range.rangeFailed.value).toBe(true)
    expect(range.loading.value).toBe(true)
    expect(loaded).toHaveLength(0)
    error.mockRestore()
  })

  it('leaves the grid as it was when a reload after a write fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    let fail = false
    const { range } = setup({ appointments: () => (fail ? { data: null, error: { message: 'down' } } : { data: [{ id: 'a1', patient_id: 'p1' }], error: null }) })
    await range.loadAppointments()
    fail = true
    await range.loadAppointments(true)
    expect(range.rangeFailed.value).toBe(false)
    expect(range.appointments.value.map((a) => a.id)).toEqual(['a1'])
    error.mockRestore()
  })

  it('keeps the classes it holds on a reload after a write, if they are this range’s', async () => {
    const { range, sentCount } = setup({ class_sessions: () => ({ data: [{ id: 'c1' }], error: null }) })
    await range.loadAppointments()
    await range.loadAppointments(true, true)
    expect(sentCount('class_sessions')).toBe(1)
    expect(range.classSessions.value).toEqual([{ id: 'c1' }])
  })

  it('reloads in place while a block is carried into the next week, and keeps it', async () => {
    const { range } = setup(
      { appointments: () => ({ data: [{ id: 'a1', patient_id: 'p1' }], error: null }) },
      { holdsGrid: () => true, keepRows: (rows) => [...rows, { id: 'dragged', patient_id: 'p9' }] },
    )
    range.loading.value = false
    const load = range.loadAppointments()
    expect(range.loading.value).toBe(false)
    await load
    expect(range.appointments.value.map((a) => a.id)).toEqual(['a1', 'dragged'])
  })

  it('reads nothing with no clinic, and tells the page', async () => {
    const onNoClinic = vi.fn()
    const { range, calls } = setup({}, { clinicId: () => null, onNoClinic })
    await range.loadAppointments()
    expect(calls).toHaveLength(0)
    expect(range.loading.value).toBe(false)
    expect(onNoClinic).toHaveBeenCalledOnce()
  })
})

describe('blocked time and bands', () => {
  it('reads both for the range and marks the bands', async () => {
    const { range } = setup({
      availability_blocks: () => ({ data: [{ id: 'b1', kind: 'absence' }], error: null }),
      calendar_bands: () => ({ data: [{ id: 'f1' }], error: null }),
    })
    await range.loadAvailabilityBlocks()
    expect(range.availabilityBlocks.value.map((b) => b.id)).toEqual(['b1'])
    expect(range.calendarBands.value).toEqual([{ id: 'f1', kind: null, band: true }])
  })

  it('shows blocked time without the bands when the bands cannot be read', async () => {
    const { range } = setup({
      availability_blocks: () => ({ data: [{ id: 'b1' }], error: null }),
      calendar_bands: () => ({ data: null, error: { message: 'down' } }),
    })
    await range.loadAvailabilityBlocks()
    expect(range.availabilityBlocks.value.map((b) => b.id)).toEqual(['b1'])
    expect(range.calendarBands.value).toEqual([])
  })
})
