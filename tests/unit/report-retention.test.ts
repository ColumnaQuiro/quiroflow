import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { readReportRetentionRows, useReportRetention, type ReportRetentionPlan } from '../../composables/useReportRetention'
import type { CareStopRow, RetentionVisit, WinBackContact } from '../../utils/retentionStats'

// A completed visit at 10:00 UTC, booked a week before.
function visit(patient: string, day: string, practitioner: string | null, status = 'completed', createdDay?: string): RetentionVisit {
  const created = createdDay ?? new Date(Date.parse(`${day}T10:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10)
  return { patient_id: patient, practitioner_id: practitioner, starts_at: `${day}T10:00:00Z`, ends_at: `${day}T10:30:00Z`, status, created_at: `${created}T09:00:00Z` }
}

function plan(patient: string, practitioner: string | null, daysOverdue: number): ReportRetentionPlan {
  return { patient_id: patient, default_practitioner_id: practitioner, first_name: 'Ana', last_name: 'Prueba', care_plan_name: 'Plan', total_visits: 10, completed_in_plan: 4, last_appointment_at: null, days_overdue: daysOverdue }
}

function retention(
  rows: { visits?: RetentionVisit[]; plans?: ReportRetentionPlan[]; contacts?: WinBackContact[]; stops?: CareStopRow[] },
  opts: { practitioner?: string; clinic?: string } = {},
) {
  return useReportRetention({
    visits: ref(rows.visits ?? []),
    plans: ref(rows.plans ?? []),
    contacts: ref(rows.contacts ?? []),
    stops: ref(rows.stops ?? []),
    range: ref({ from: '2026-01-01', to: '2026-12-31' }),
    practitionerId: ref(opts.practitioner ?? ''),
    clinicId: ref(opts.clinic ?? ''),
    now: new Date('2026-12-21T12:00:00Z'),
  })
}

describe('readReportRetentionRows', () => {
  it('asks report_retention_rows for the clinic, or every clinic', async () => {
    const calls: unknown[] = []
    const supabase = { rpc: async (name: string, args: unknown) => { calls.push([name, args]); return { data: {}, error: null } } }
    await readReportRetentionRows(supabase, 'c1')
    await readReportRetentionRows(supabase, '')
    expect(calls).toEqual([
      ['report_retention_rows', { p_clinic_id: 'c1' }],
      ['report_retention_rows', { p_clinic_id: null }],
    ])
  })

  it('takes a source whose own read failed (null) as nothing, and hides win-back without contacts', async () => {
    const supabase = { rpc: async () => ({ data: { visits: [visit('a', '2026-03-02', 'p1')], plans: null, contacts: null, stops: null }, error: null }) }
    const rows = await readReportRetentionRows(supabase, null)
    expect(rows).toMatchObject({ plans: [], contacts: [], stops: [], seesContacts: false })
    expect(rows.visits).toHaveLength(1)
  })

  it('shows win-back once the role reads some contacts', async () => {
    const supabase = { rpc: async () => ({ data: { visits: [], plans: [], contacts: [{ patient_id: 'a', created_at: '2026-03-01T09:00:00Z' }], stops: [] }, error: null }) }
    expect((await readReportRetentionRows(supabase, null)).seesContacts).toBe(true)
  })

  it('throws when the request fails, rather than showing a clinic where nobody came back', async () => {
    const supabase = { rpc: async () => ({ data: null, error: new Error('permission denied') }) }
    await expect(readReportRetentionRows(supabase, null)).rejects.toThrow('permission denied')
  })
})

describe('useReportRetention', () => {
  const visits = [
    visit('a', '2026-03-02', 'p1'),
    visit('a', '2026-03-09', 'p2'), // came back, with someone else
    visit('b', '2026-03-03', 'p2'),
    visit('c', '2026-04-01', 'p1'),
  ]

  it('starts a practitioner\'s cohorts from the patients they saw first, and counts the comeback with whoever it was', () => {
    const all = retention({ visits })
    expect(all.totals.value.newPatients).toBe(3)
    expect(all.cohorts.value.map((r) => r.month)).toEqual(['2026-04', '2026-03']) // newest first
    const p1 = retention({ visits }, { practitioner: 'p1' })
    expect(p1.totals.value.newPatients).toBe(2)
    expect(p1.cohorts.value.find((r) => r.month === '2026-03')).toMatchObject({ patients: 1, cameBack: 1 })
  })

  it('narrows rebooking to the chosen practitioner\'s visits', () => {
    expect(retention({ visits }).rebooking.value.map((r) => r.practitionerId).sort()).toEqual(['p1', 'p2'])
    const p2 = retention({ visits }, { practitioner: 'p2' })
    expect(p2.rebooking.value.map((r) => [r.practitionerId, r.visits])).toEqual([['p2', 2]])
  })

  it('lists the chosen practitioner\'s unfinished plans and counts the ones over a month late', () => {
    const plans = [plan('a', 'p1', 45), plan('b', 'p1', 10), plan('c', 'p2', 90)]
    const all = retention({ plans })
    expect(all.visiblePlans.value).toHaveLength(3)
    expect(all.longGone.value).toBe(2)
    const p1 = retention({ plans }, { practitioner: 'p1' })
    expect(p1.visiblePlans.value.map((p) => p.patient_id)).toEqual(['a', 'b'])
    expect(p1.longGone.value).toBe(1)
  })

  it('counts win-back from the visits booked after a contact', () => {
    const contacts = [{ patient_id: 'z', created_at: '2026-05-01T09:00:00Z' }, { patient_id: 'y', created_at: '2026-05-02T09:00:00Z' }]
    const s = retention({ contacts, visits: [visit('z', '2026-05-10', 'p1', 'completed', '2026-05-03')] })
    expect(s.winBack.value).toMatchObject({ contacted: 2, booked: 1 })
  })

  it('counts the reasons patients stopped in the range, narrowed to the clinic', () => {
    const stops: CareStopRow[] = [
      { reason_id: 'r1', practitioner_id: 'p1', clinic_id: 'c1', recorded_at: '2026-06-01T09:00:00Z' },
      { reason_id: 'r1', practitioner_id: 'p1', clinic_id: 'c2', recorded_at: '2026-06-02T09:00:00Z' },
      { reason_id: 'r2', practitioner_id: 'p2', clinic_id: 'c1', recorded_at: '2025-06-02T09:00:00Z' }, // before the range
    ]
    expect(retention({ stops }).stopCounts.value.total).toBe(2)
    expect(retention({ stops }, { clinic: 'c1' }).stopCounts.value.total).toBe(1)
  })
})
