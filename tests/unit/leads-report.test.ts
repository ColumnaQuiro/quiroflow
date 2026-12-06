import { describe, expect, it } from 'vitest'
import { leadReach } from '../../utils/leadReach'
import { NO_FILTERS, leadInList, leadsReport, monthsCovered, previousPeriod, spendInPeriod, type LeadsReportInput, type LeadsReportLead } from '../../utils/leadsReport'

// Reports › Leads: cost per lead and per new patient over the leads of paid
// channels, spend over the report's own days, money withheld when a filter
// narrows the leads but cannot narrow the spend.

let n = 0
function lead(over: Partial<LeadsReportLead> & { furthest?: string }): LeadsReportLead {
  const furthest = over.furthest ?? over.furthestStage ?? 'new'
  return {
    id: `l${++n}`,
    at: new Date('2026-11-10T10:00:00').getTime(),
    name: 'Persona Inventada',
    stage: furthest,
    furthestStage: furthest,
    source: 'Meta Ads · Lumbar',
    clinicId: 'c1',
    ownerId: null,
    aiHandled: false,
    estimatedValueCents: null,
    campaign: null,
    adSet: null,
    reached: leadReach(furthest),
    appointmentDue: false,
    firstContactAt: null,
    firstAppointmentAt: null,
    firstAppointmentAttended: null,
    ...over,
  }
}

function input(over: Partial<LeadsReportInput>): LeadsReportInput {
  return {
    leads: [],
    monthlySpend: [],
    metaSpend: null,
    fromDay: '2026-11-01',
    toDay: '2026-11-30',
    defaultValueCents: 38_000,
    filters: NO_FILTERS,
    now: new Date('2026-12-06T10:00:00').getTime(),
    ...over,
  }
}

describe('spend over the period', () => {
  it('counts every month the period touches, whole', () => {
    const rows = [
      { channel: 'Google Ads', amount_cents: 31_000, period_month: '2026-10-01' },
      { channel: 'Google Ads', amount_cents: 30_000, period_month: '2026-11-01' },
      { channel: 'Meta Ads', amount_cents: 5_000, period_month: '2026-12-01' },
    ]
    expect(spendInPeriod(rows, '2026-11-01', '2026-11-30').get('Google Ads')).toBe(30_000)
    expect(spendInPeriod(rows, '2026-11-01', '2026-11-07').get('Google Ads')).toBe(30_000)
    expect(spendInPeriod(rows, '2026-10-30', '2026-11-03').get('Google Ads')).toBe(61_000)
    expect(spendInPeriod(rows, '2026-11-01', '2026-11-30').has('Meta Ads')).toBe(false)
  })

  it('reads Meta over the same whole months', () => {
    expect(monthsCovered('2026-10-30', '2026-11-03')).toEqual({ fromDay: '2026-10-01', toDay: '2026-11-30' })
    expect(monthsCovered('2026-02-10', '2026-02-12')).toEqual({ fromDay: '2026-02-01', toDay: '2026-02-28' })
  })
})

describe('filters that narrow leads but not spend', () => {
  it('withhold money under a stage filter too', () => {
    const leads = [lead({ furthest: 'converted' }), lead({})]
    const r = leadsReport(input({ leads, monthlySpend: [{ channel: 'Meta Ads', amount_cents: 10_000, period_month: '2026-11-01' }], filters: { ...NO_FILTERS, stage: 'converted' } }))
    expect(r.totals.leads).toBe(1)
    expect(r.totals.spendCents).toBeNull()
    expect(r.spendWithheld).toBe('stage')
  })

  it('counts contacted beside the other funnel steps, per channel', () => {
    const leads = [lead({ furthest: 'contacted' }), lead({ furthest: 'booked' }), lead({})]
    expect(leadsReport(input({ leads })).channels[0]).toMatchObject({ leads: 3, contacted: 2, booked: 1 })
  })
})

describe('the period before', () => {
  it('is the month before a whole month', () => {
    expect(previousPeriod('2026-11-01', '2026-11-30')).toEqual({ fromDay: '2026-10-01', toDay: '2026-10-31' })
    expect(previousPeriod('2026-03-01', '2026-03-31')).toEqual({ fromDay: '2026-02-01', toDay: '2026-02-28' })
  })
  it('is the same number of days just before anything else', () => {
    expect(previousPeriod('2026-11-24', '2026-11-30')).toEqual({ fromDay: '2026-11-17', toDay: '2026-11-23' })
  })
})

describe('cost per lead and per new patient', () => {
  it('divides spend by the leads of channels that had spend, not by every lead', () => {
    const leads = [
      ...Array.from({ length: 4 }, () => lead({ source: 'Meta Ads · Lumbar' })),
      lead({ source: 'Meta Ads · Lumbar', furthest: 'converted' }),
      lead({ source: null }), // walk-in: Direct, no spend
      lead({ source: 'Web', furthest: 'converted' }),
    ]
    const r = leadsReport(input({ leads, monthlySpend: [{ channel: 'Meta Ads', amount_cents: 10_000, period_month: '2026-11-01' }] }))
    expect(r.totals.leads).toBe(7)
    expect(r.totals.paidLeads).toBe(5)
    expect(r.totals.costPerLeadCents).toBe(2_000)
    expect(r.totals.converted).toBe(2)
    expect(r.totals.costPerNewPatientCents).toBe(10_000)
    expect(r.totals.roas).toBeCloseTo(38_000 / 10_000)
  })

  it('leaves them blank, not zero, with no spend at all', () => {
    const r = leadsReport(input({ leads: [lead({})] }))
    expect(r.totals.spendCents).toBeNull()
    expect(r.totals.costPerLeadCents).toBeNull()
    expect(r.totals.roas).toBeNull()
  })

  it("uses Meta's reading for the days over the monthly Meta figure", () => {
    const r = leadsReport(
      input({
        leads: [lead({ campaign: 'Primera visita', adSet: 'Lumbar' })],
        monthlySpend: [{ channel: 'Meta Ads', amount_cents: 99_000, period_month: '2026-11-01' }],
        metaSpend: [{ campaign: 'Primera visita', adSet: 'Lumbar', amountCents: 5_000 }],
      }),
    )
    expect(r.totals.spendCents).toBe(5_000)
    expect(r.channels[0]).toMatchObject({ channel: 'Meta Ads', spendCents: 5_000, spendFrom: 'meta' })
  })

  it('withholds money under a clinic filter, which narrows leads but not spend', () => {
    const leads = [lead({ clinicId: 'c1' }), lead({ clinicId: 'c2' })]
    const r = leadsReport(input({ leads, monthlySpend: [{ channel: 'Meta Ads', amount_cents: 10_000, period_month: '2026-11-01' }], filters: { ...NO_FILTERS, clinicId: 'c1' } }))
    expect(r.totals.leads).toBe(1)
    expect(r.totals.spendCents).toBeNull()
    expect(r.spendWithheld).toBe('clinic')
    expect(r.channels.every((c) => c.spendCents === null)).toBe(true)
  })
})

describe('campaigns', () => {
  it('gives each ad set its own spend, and lists one Meta charged for that brought nobody', () => {
    const leads = [
      lead({ campaign: 'Primera visita', adSet: 'Lumbar' }),
      lead({ campaign: 'Primera visita', adSet: 'Lumbar', furthest: 'converted' }),
      lead({ source: 'Google Ads', campaign: 'Búsqueda', adSet: null }),
      lead({ campaign: null }),
    ]
    const r = leadsReport(
      input({
        leads,
        metaSpend: [
          { campaign: 'Primera visita', adSet: 'Lumbar', amountCents: 6_000 },
          { campaign: 'Retargeting', adSet: 'Web 30 días', amountCents: 1_400 },
        ],
      }),
    )
    const lumbar = r.campaigns.find((c) => c.adSet === 'Lumbar')!
    expect(lumbar).toMatchObject({ leads: 2, spendCents: 6_000, costPerLeadCents: 3_000, converted: 1, costPerNewPatientCents: 6_000 })
    expect(r.campaigns.find((c) => c.campaign === 'Búsqueda')).toMatchObject({ channel: 'Google Ads', spendCents: null, leads: 1 })
    expect(r.campaigns.find((c) => c.campaign === 'Retargeting')).toMatchObject({ leads: 0, spendCents: 1_400, costPerLeadCents: null })
    expect(r.withoutCampaign).toBe(1)
  })
})

describe('the list and the funnel', () => {
  it('sorts each lead into the chips by what happened to it', () => {
    const fresh = lead({})
    const messaged = lead({ reached: leadReach('new', { contacted: true, booked: false, attended: false, appointment_due: false }) })
    const booked = lead({ furthest: 'booked' })
    const lost = lead({ stage: 'lost', furthestStage: 'contacted', reached: leadReach('contacted') })
    expect(leadInList(fresh, 'uncontacted')).toBe(true)
    expect(leadInList(messaged, 'uncontacted')).toBe(false)
    expect(leadInList(messaged, 'no_appointment')).toBe(true)
    expect(leadInList(booked, 'booked')).toBe(true)
    expect(leadInList(lost, 'lost')).toBe(true)
    expect(leadInList(lost, 'no_appointment')).toBe(false)
  })

  it('counts the show rate over booked leads whose visit has come round', () => {
    const leads = [
      lead({ furthest: 'showed', appointmentDue: true }),
      lead({ furthest: 'booked', appointmentDue: true }),
      lead({ furthest: 'booked', appointmentDue: false }), // next week: not a no-show yet
    ]
    expect(leadsReport(input({ leads })).totals.showRate).toBe(50)
  })

  it('buckets by week from the first day, and by month past three months', () => {
    const r = leadsReport(input({ leads: [lead({ at: new Date('2026-11-29T09:00:00').getTime() })] }))
    expect(r.bucketBy).toBe('week')
    expect(r.buckets.map((b) => b.from)).toEqual(['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29'])
    expect(r.buckets.at(-1)).toMatchObject({ to: '2026-11-30', leads: 1 })
    const long = leadsReport(input({ fromDay: '2026-06-01', toDay: '2026-11-30' }))
    expect(long.bucketBy).toBe('month')
    expect(long.buckets).toHaveLength(6)
  })
})
