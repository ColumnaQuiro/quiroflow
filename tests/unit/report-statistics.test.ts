import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import {
  readReportStatisticsRows,
  reportStatisticsDelta,
  useReportStatistics,
  type ReportStatisticsAppointment,
  type ReportStatisticsType,
} from '../../composables/useReportStatistics'

// Local wall-clock times, as the page reads them (rangeBounds is local too).
function visit(
  patient: string,
  day: string,
  stage: string | null,
  status = 'completed',
  extra: Partial<ReportStatisticsAppointment> = {},
): ReportStatisticsAppointment {
  const starts_at = new Date(`${day}T10:00:00`).toISOString()
  return {
    patient_id: patient,
    starts_at,
    status,
    appointment_type_id: stage,
    practitioner_id: 'pr1',
    clinic_id: 'c1',
    at: Date.parse(starts_at),
    stage,
    ...extra,
  }
}

const en = (a: string) => a

function statistics(rows: ReportStatisticsAppointment[], opts: { from?: string; to?: string; practitioner?: string; clinic?: string; types?: ReportStatisticsType[] } = {}) {
  return useReportStatistics({
    appointments: ref(rows),
    types: ref(opts.types ?? []),
    range: ref({ from: opts.from ?? '2026-11-01', to: opts.to ?? '2026-11-30' }),
    practitionerId: ref(opts.practitioner ?? ''),
    clinicId: ref(opts.clinic ?? ''),
    t: en,
    now: () => new Date(2026, 10, 15),
  })
}

const tile = (s: ReturnType<typeof statistics>, key: string) => s.tiles.value.find((x) => x.key === key)!

describe('readReportStatisticsRows', () => {
  it('reads report_statistics_rows once, gives each visit its type\'s stage and sorts them by time', async () => {
    const calls: string[] = []
    const supabase = {
      rpc: async (name: string) => {
        calls.push(name)
        return {
          data: {
            appointments: [
              { patient_id: 'a', starts_at: '2026-11-03T10:00:00Z', status: 'completed', appointment_type_id: 't2', practitioner_id: null, clinic_id: null },
              { patient_id: 'b', starts_at: '2026-11-01T10:00:00Z', status: 'booked', appointment_type_id: 'gone', practitioner_id: null, clinic_id: null },
            ],
            appointment_types: [{ id: 't2', name: 'Ajuste', stage: 'adjustment' }],
          },
          error: null,
        }
      },
    }
    const { appointments, types } = await readReportStatisticsRows(supabase)
    expect(calls).toEqual(['report_statistics_rows'])
    expect(appointments.map((a) => [a.patient_id, a.stage])).toEqual([['b', null], ['a', 'adjustment']])
    expect(appointments[1].at).toBe(Date.parse('2026-11-03T10:00:00Z'))
    expect(types).toEqual([{ id: 't2', name: 'Ajuste', stage: 'adjustment' }])
  })

  it('throws when the read fails, rather than showing an empty month', async () => {
    const supabase = { rpc: async () => ({ data: null, error: new Error('permission denied') }) }
    await expect(readReportStatisticsRows(supabase)).rejects.toThrow('permission denied')
  })
})

describe('useReportStatistics', () => {
  it('counts attended visits by stage in the range, against the same dates a month earlier, with booked and missed beside them', () => {
    const s = statistics([
      visit('a', '2026-11-05', 'first_visit'),
      visit('b', '2026-11-06', 'first_visit'),
      visit('c', '2026-11-20', 'first_visit', 'booked'),
      visit('d', '2026-11-21', 'first_visit', 'no_show'),
      visit('e', '2026-11-22', 'first_visit', 'cancelled'),
      visit('f', '2026-10-10', 'first_visit'),
      visit('a', '2026-11-12', 'adjustment'),
      visit('a', '2026-12-01', 'adjustment'), // after the range
    ])
    expect(tile(s, 'first_visit')).toMatchObject({ value: 2, previous: 1, booked: 1, missed: 2 })
    expect(tile(s, 'adjustment')).toMatchObject({ value: 1, previous: 0 })
    expect(tile(s, 'total')).toMatchObject({ value: 3, previous: 1 })
  })

  it('counts a patient\'s first and second revision in the window they fall in', () => {
    const s = statistics([
      visit('a', '2026-10-20', 'revision'),
      visit('a', '2026-11-10', 'revision'),
      visit('b', '2026-11-11', 'revision'),
      visit('b', '2026-11-25', 'revision'),
    ])
    expect(tile(s, 'revision1')).toMatchObject({ value: 1, previous: 1 })
    expect(tile(s, 'revision2')).toMatchObject({ value: 2, previous: 0 })
  })

  it('converts a first report to an adjustment only when the adjustment comes after it', () => {
    const s = statistics([
      visit('a', '2026-11-02', 'report'),
      visit('a', '2026-11-09', 'adjustment'),
      visit('b', '2026-11-03', 'report'),
      visit('c', '2026-11-04', 'adjustment'),
      visit('c', '2026-11-05', 'report'), // adjustment before the report does not count
      visit('d', '2026-10-01', 'report'), // first report before the range
      visit('d', '2026-11-06', 'report'),
      visit('d', '2026-11-07', 'adjustment'),
    ])
    expect(s.conversionToAdjustment.value).toEqual({ pct: 33, converted: 1, reached: 3 })
    expect(s.previousConversionToAdjustment.value).toEqual({ pct: 100, converted: 1, reached: 1 })
    expect(s.retentionToMaintenance.value).toBeNull()
  })

  it('works out retention as the share of the range\'s patients seen before it, and PVA as visits per new patient', () => {
    const s = statistics([
      visit('a', '2026-09-01', 'adjustment'),
      visit('a', '2026-11-03', 'adjustment'),
      visit('b', '2026-11-04', 'first_visit'),
      visit('b', '2026-11-11', 'report'),
      visit('b', '2026-11-18', 'adjustment'),
      visit('c', '2026-11-05', 'first_visit_offer'),
    ])
    expect(s.retentionRate.value).toBe(33)
    expect(s.pva.value).toBe(5 / 2)
    expect(s.pvaPartsLabel.value).toBe('5 visits · 2 new patients')
  })

  it('scopes every figure to the chosen practitioner and clinic', () => {
    const rows = [
      visit('a', '2026-11-05', 'first_visit'),
      visit('b', '2026-11-06', 'first_visit', 'completed', { practitioner_id: 'pr2' }),
      visit('c', '2026-11-07', 'first_visit', 'completed', { clinic_id: 'c2' }),
    ]
    expect(tile(statistics(rows), 'first_visit').value).toBe(3)
    expect(tile(statistics(rows, { practitioner: 'pr2' }), 'first_visit').value).toBe(1)
    expect(tile(statistics(rows, { clinic: 'c1' }), 'first_visit').value).toBe(2)
  })

  it('compares 31 March with the end of February, not with 3 March', () => {
    const s = statistics([visit('a', '2026-02-28', 'first_visit'), visit('b', '2026-03-03', 'first_visit')], { from: '2026-03-01', to: '2026-03-31' })
    expect(tile(s, 'first_visit')).toMatchObject({ value: 1, previous: 1 })
  })

  it('charts the twelve months up to today and names the types with no stage', () => {
    const s = statistics([visit('a', '2026-11-02', 'report'), visit('a', '2026-11-09', 'adjustment')], {
      types: [{ id: '1', name: 'Revisión 2', stage: null }, { id: '2', name: 'Ajuste', stage: 'adjustment' }, { id: '3', name: 'Revision 1', stage: null }],
    })
    expect(s.trendRates.value.map((r) => r.key)).toEqual([
      '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11',
    ])
    expect(s.trendLabels.value).toHaveLength(12)
    expect(s.trendRates.value.at(-1)).toMatchObject({ conversion: 100, overall: 0, pva: null })
    expect(s.unclassifiedTypeNames.value).toEqual(['Revision 1', 'Revisión 2'])
  })
})

describe('reportStatisticsDelta', () => {
  it('is the rounded change against the month before, or nothing when there was nothing before', () => {
    expect(reportStatisticsDelta(3, 2)).toEqual({ pct: 50, up: true })
    expect(reportStatisticsDelta(1, 4)).toEqual({ pct: 75, up: false })
    expect(reportStatisticsDelta(5, 0)).toBeNull()
  })
})
