import { describe, expect, it } from 'vitest'
import {
  mbAppointmentRef,
  mbBonoRef,
  mbPatientRef,
  mindbodySlug,
  mindbodyAppointmentRows,
  mindbodyBalances,
  mindbodyCatalogue,
  mindbodyHoldings,
  mindbodyInfoTargets,
  mindbodyInstant,
  mindbodyLedgerRows,
  mindbodyPatientRow,
  mindbodyPatients,
  mindbodyPaymentMethod,
  mindbodyPhone,
  mindbodyUsualPractitioner,
  type MindbodyClient,
  type MindbodySnapshot,
} from '../../utils/mindbodyRows'

// What a Mindbody site becomes in QuiroFlow (utils/mindbodyRows.ts). Every
// person, number and amount here is invented.

const LA = 'America/Los_Angeles'

const client = (over: Partial<MindbodyClient> = {}): MindbodyClient => ({
  Id: '100001',
  UniqueId: 5001,
  FirstName: 'Ana',
  LastName: 'Example',
  Email: 'Ana.Example@example.test',
  MobilePhone: '(555) 010-2030',
  HomePhone: '1-555-010-2030',
  Active: true,
  ...over,
})

function snapshot(over: Partial<MindbodySnapshot> = {}): MindbodySnapshot {
  return {
    readAt: '2026-12-15T00:00:00Z', siteId: '-99', site: { Id: -99, CurrencyIsoCode: 'USD', CountryCode: 'US', TimeZone: LA },
    locations: [], programs: [], sessionTypes: [], staff: [], services: [], contracts: [], clients: [], appointments: [], sales: [], visits: [], clientInfo: [],
    ...over,
  }
}

describe('patients', () => {
  it('references a client by the client Id, as the reports-based import did', () => {
    expect(mbPatientRef(client())).toBe('MB-100001')
    expect(mbPatientRef(client({ Id: ' 100000305 ' }))).toBe('MB-100000305')
  })

  it('makes appointment and bono references the reports-based import made', () => {
    expect(mbAppointmentRef(42, '100001')).toBe('MB-appt-42-100001')
    expect(mindbodySlug('10 Visit Package (New Patients)')).toBe('10-visit-package-new-patients')
    expect(mindbodySlug('Ajuste quiropráctico')).toBe('ajuste-quiropractico')
    expect(mbBonoRef('100001', '2026-03-01', '10 Visit Package')).toBe('MB-bono-100001-20260301-10-visit-package')
  })

  it('maps a client, keeping one copy of the same number typed two ways', () => {
    const row = mindbodyPatientRow(client({ City: 'Springfield', State: 'OR', AddressLine1: '1 Test St', AddressLine2: 'Apt 2', Gender: 'Female', RedAlert: 'Allergic to latex', Notes: 'Prefers mornings', BirthDate: '1985-04-12T00:00:00', AccountBalance: -45.5 }))
    expect(row.ref).toBe('MB-100001')
    expect(row.fields).toMatchObject({ first_name: 'Ana', last_name: 'Example', email: 'ana.example@example.test', city: 'Springfield, OR', address: '1 Test St, Apt 2', gender: 'female', date_of_birth: '1985-04-12', status: 'active' })
    expect(row.phones).toEqual([{ country_code: 'US', number: '5550102030' }])
    expect(row.fill).toEqual({ notes: 'Prefers mornings', sticky_note: 'Allergic to latex' })
    expect(row.balanceCents).toBe(-4550)
  })

  it('keeps an inactive client inactive, and drops an impossible birth date', () => {
    const row = mindbodyPatientRow(client({ Active: false, BirthDate: '2999-01-01T00:00:00' }))
    expect(row.fields.status).toBe('inactive')
    expect(row.fields.date_of_birth).toBeNull()
  })

  it('reads numbers with no country code as the site\'s country', () => {
    expect(mindbodyPhone('555 010 2030')).toEqual({ country_code: 'US', number: '5550102030' })
    expect(mindbodyPhone('+34 600 000 000')).toEqual({ country_code: 'ES', number: '600000000' })
    expect(mindbodyPhone('   ')).toBeNull()
  })

  it('brings only clients who booked, visited or bought, unless asked for everyone', () => {
    const s = snapshot({
      clients: [client(), client({ Id: '100002', UniqueId: 5002 }), client({ Id: '100003', UniqueId: 5003 })],
      appointments: [{ Id: 1, ClientId: '100001', StartDateTime: '2026-01-05T09:00:00' }],
      sales: [{ Id: 9, ClientId: '100002', SaleDateTime: '2026-01-05T09:00:00Z', PurchasedItems: [], Payments: [] }],
    })
    expect(mindbodyPatients(s, 'patients').map((c) => c.Id)).toEqual(['100001', '100002'])
    expect(mindbodyPatients(s, 'everyone')).toHaveLength(3)
  })

  it('asks per client only for those with something recent', () => {
    const s = snapshot({
      clients: [client(), client({ Id: '100002', UniqueId: 5002 }), client({ Id: '100003', UniqueId: 5003 })],
      appointments: [{ Id: 1, ClientId: '100001', StartDateTime: '2026-06-05T09:00:00' }, { Id: 2, ClientId: '100003', StartDateTime: '2019-06-05T09:00:00' }],
      sales: [{ Id: 9, ClientId: '100002', SaleDateTime: '2025-06-05T09:00:00Z' }],
    })
    expect(mindbodyInfoTargets(s, 'patients', new Date('2026-12-15T00:00:00Z')).sort()).toEqual(['100001', '100002'])
  })

  it('takes the practitioner seen most often as the usual one', () => {
    const s = snapshot({
      staff: [{ Id: 1, FirstName: 'Pat', LastName: 'One' }, { Id: 2, FirstName: 'Sam', LastName: 'Two' }],
      appointments: [
        { Id: 1, ClientId: '100001', StaffId: 1, StartDateTime: '2026-01-01T09:00:00' },
        { Id: 2, ClientId: '100001', StaffId: 2, StartDateTime: '2026-01-02T09:00:00' },
        { Id: 3, ClientId: '100001', StaffId: 2, StartDateTime: '2026-01-03T09:00:00' },
        { Id: 4, ClientId: '100001', StaffId: 1, StartDateTime: '2026-01-04T09:00:00', Status: 'Cancelled' },
      ],
    })
    expect(mindbodyUsualPractitioner(s).get('100001')).toBe('Sam Two')
  })
})

describe('appointments', () => {
  it('reads Mindbody\'s wall clock in the site\'s zone, Z or not', () => {
    expect(mindbodyInstant('2026-07-01T09:30:00', LA)).toBe('2026-07-01T16:30:00.000Z')
    expect(mindbodyInstant('2026-01-15T09:30:00Z', LA)).toBe('2026-01-15T17:30:00.000Z')
  })

  it('maps statuses, lengths, types and class visits', () => {
    const s = snapshot({
      clients: [client()],
      staff: [{ Id: 7, FirstName: 'Pat', LastName: 'One' }],
      sessionTypes: [{ Id: 3, Name: 'Adjustment', DefaultTimeLength: 15 }],
      appointments: [
        { Id: 1, ClientId: '100001', StaffId: 7, SessionTypeId: 3, Status: 'Completed', StartDateTime: '2026-01-05T09:00:00', EndDateTime: '2026-01-05T09:20:00' },
        { Id: 2, ClientId: '100001', StaffId: 7, SessionTypeId: 3, Status: 'NoShow', StartDateTime: '2026-01-06T09:00:00', Duration: 10 },
        { Id: 3, ClientId: '100001', StaffId: 7, SessionTypeId: 3, Status: 'Booked', StartDateTime: '2026-01-07T09:00:00' },
        { Id: 4, ClientId: '100001', StaffId: 7, SessionTypeId: 3, Status: 'Booked', StartDateTime: '2027-01-07T09:00:00' },
        { Id: 5, ClientId: '100001', StaffId: 7, Status: 'LateCancelled', StartDateTime: '2026-01-08T09:00:00' },
        { Id: 6, ClientId: '100001', StaffId: 7, Status: 'Booked', StartDateTime: '2027-01-08T09:00:00', IsWaitlist: true },
        { Id: 7, ClientId: 'nobody', StartDateTime: '2026-01-08T09:00:00' },
      ],
      visits: [
        { Id: 70, ClassId: 11, ClientId: '100001', Name: 'Open adjusting', StartDateTime: '2026-02-01T08:00:00', EndDateTime: '2026-02-01T08:30:00', SignedIn: true },
        { Id: 71, ClassId: 11, ClientId: '100001', Name: 'Open adjusting', StartDateTime: '2026-02-02T08:00:00', Missed: true },
        { Id: 72, ClassId: 0, AppointmentId: 1, ClientId: '100001', StartDateTime: '2026-01-05T09:00:00' },
      ],
    })
    const { rows, unknownClient, waitlist } = mindbodyAppointmentRows(s, LA, '2026-12-15T00:00:00.000Z')
    const by = new Map(rows.map((r) => [r.ref, r]))
    expect(by.get('MB-appt-1-100001')).toMatchObject({ status: 'completed', minutes: 20, type: 'Adjustment', practitioner: 'Pat One', patientRef: 'MB-100001' })
    expect(by.get('MB-appt-2-100001')).toMatchObject({ status: 'no_show', minutes: 10 })
    expect(by.get('MB-appt-3-100001')).toMatchObject({ status: 'completed', unmarked: true, minutes: 15 })
    expect(by.get('MB-appt-4-100001')).toMatchObject({ status: 'booked', unmarked: false })
    expect(by.get('MB-appt-5-100001')).toMatchObject({ status: 'cancelled', type: 'Appointment' })
    expect(by.get('MB-visit-70')).toMatchObject({ status: 'completed', minutes: 30, isClass: true, type: 'Open adjusting' })
    expect(by.get('MB-visit-71')).toMatchObject({ status: 'no_show' })
    expect(by.has('MB-visit-72')).toBe(false)
    expect(waitlist).toBe(1)
    expect(unknownClient).toBe(1)
  })
})

describe('sales and payments', () => {
  const s = snapshot({
    clients: [client()],
    sales: [
      // A package paid by card.
      { Id: 1, ClientId: '100001', SaleDateTime: '2026-03-01T10:00:00Z', PurchasedItems: [{ Id: 1500, Description: '10 visits', TotalAmount: 400 }], Payments: [{ Id: 11, Amount: 400, Type: 'Credit (Visa/MC)' }] },
      // Money paid onto the account ahead of anything.
      { Id: 2, ClientId: '100001', SaleDateTime: '2026-03-02T10:00:00Z', PurchasedItems: [{ Id: 1, Description: 'Payment on Account', TotalAmount: 100 }], Payments: [{ Id: 21, Amount: 100, Type: 'Cash' }] },
      // A visit paid from the account.
      { Id: 3, ClientId: '100001', SaleDateTime: '2026-03-03T10:00:00Z', PurchasedItems: [{ Id: 1501, Description: 'Single visit', TotalAmount: 60 }], Payments: [{ Id: 31, Amount: 60, Type: 'Account' }] },
      // Half paid.
      { Id: 4, ClientId: '100001', SaleDateTime: '2026-03-04T10:00:00Z', PurchasedItems: [{ Id: 1501, Description: 'Single visit', TotalAmount: 60 }], Payments: [{ Id: 41, Amount: 30, Type: 'Check' }] },
      // A return.
      { Id: 5, ClientId: '100001', SaleDateTime: '2026-03-05T10:00:00Z', PurchasedItems: [{ Id: 1501, Description: 'Single visit', TotalAmount: -60 }], Payments: [{ Id: 51, Amount: -60, Type: 'Cash' }] },
      // A comp.
      { Id: 6, ClientId: '100001', SaleDateTime: '2026-03-06T10:00:00Z', PurchasedItems: [{ Id: 1501, Description: 'Single visit', TotalAmount: 0 }], Payments: [] },
      { Id: 7, ClientId: 'nobody', SaleDateTime: '2026-03-06T10:00:00Z', PurchasedItems: [{ Id: 1501, TotalAmount: 60 }], Payments: [{ Id: 71, Amount: 60, Type: 'Cash' }] },
    ],
  })
  const ledger = mindbodyLedgerRows(s, LA)

  it('makes one charge per sale, and leaves account top-ups as credit', () => {
    expect(ledger.charges.map((c) => [c.ref, c.totalCents, c.status])).toEqual([
      ['MB-sale-1', 40000, 'paid'], ['MB-sale-3', 6000, 'paid'], ['MB-sale-4', 6000, 'unpaid'],
    ])
    expect(ledger.charges[0]!.createdAt).toBe('2026-03-01T18:00:00.000Z')
    const pay = new Map(ledger.payments.map((p) => [p.ref, p]))
    expect(pay.get('MB-pay-1-11')).toMatchObject({ method: 'card', chargeRef: 'MB-sale-1', amountCents: 40000 })
    expect(pay.get('MB-pay-2-21')).toMatchObject({ method: 'cash', chargeRef: null, amountCents: 10000 })
    expect(pay.get('MB-pay-3-31')).toMatchObject({ method: 'credit', chargeRef: 'MB-sale-3' })
    expect(pay.get('MB-pay-4-41')).toMatchObject({ method: 'other', chargeRef: 'MB-sale-4' })
    expect(ledger.skipped).toEqual({ noClient: 1, refunds: 1, free: 1 })
  })

  it('leaves a balance equal to Mindbody\'s account balance', () => {
    // 400 + 100 + 30 paid in money against 400 + 60 + 60 charged: the 100
    // put on the account less the 60 spent from it, less the 30 still owed.
    expect(mindbodyBalances(ledger).get('MB-100001')).toBe(1000)
  })

  it('names payment types as the methods every clinic has', () => {
    expect(mindbodyPaymentMethod({ Type: 'Credit (AMEX)' })).toBe('card')
    expect(mindbodyPaymentMethod({ Type: 'Debit' })).toBe('card')
    expect(mindbodyPaymentMethod({ Type: 'EFT' })).toBe('transfer')
    expect(mindbodyPaymentMethod({ Type: 'Cash' })).toBe('cash')
    expect(mindbodyPaymentMethod({ Type: 'Account' })).toBe('credit')
    expect(mindbodyPaymentMethod({ Type: 'Prepaid Gift Card' })).toBe('other')
    expect(mindbodyPaymentMethod({ Type: null })).toBe('other')
  })
})

describe('packages and memberships', () => {
  const services = [
    { Id: '1500', ProductId: 1500, Name: '10 visits', Price: 400, Count: 10, Type: 'Series', ExpirationUnit: 'Months', ExpirationLength: 6, ExpirationType: 'DateOfClientFirstVisit' },
    { Id: '1501', ProductId: 1501, Name: 'Single visit', Price: 60, Count: 1, Type: 'DropIn' },
    { Id: '1502', ProductId: 1502, Name: 'Unlimited month', Price: 150, Count: 99999, Type: 'Unlimited' },
    { Id: '1503', ProductId: 1503, Name: 'Old package', Price: 100, Count: 5, Type: 'Series', Discontinued: true },
  ]

  it('sells Series as bono types and single visits as services', () => {
    const c = mindbodyCatalogue({ services })
    expect(c.packages).toEqual([{ ref: 'MB-pkg-1500', name: '10 visits', sessionCount: 10, priceCents: 40000, expiry: { count: 6, unit: 'month', from: 'first_session' } }])
    expect(c.services).toEqual([{ ref: 'MB-svc-1501', name: 'Single visit', priceCents: 6000 }])
    expect(c.unlimited).toBe(1)
  })

  it('brings packages with visits left as bonos, and running autopays as memberships', () => {
    const s = snapshot({
      clients: [client()],
      services,
      contracts: [{ Id: 40, Name: 'Wellness plan', AutopaySchedule: { FrequencyTimeUnit: 'Monthly', FrequencyValue: 1 } }],
      sales: [{ Id: 1, ClientId: '100001', SaleDateTime: '2026-03-01T10:00:00Z', PurchasedItems: [{ Id: 1500, TotalAmount: 360 }], Payments: [{ Id: 11, Amount: 360, Type: 'Cash' }] }],
      clientInfo: [{
        Id: '100001',
        services: [
          { Id: 900, ProductId: 1500, Name: '10 visits', Count: 10, Remaining: 4, PaymentDate: '2026-03-01T00:00:00', ExpirationDate: '2027-03-01T00:00:00' },
          { Id: 901, ProductId: 1500, Name: '10 visits', Count: 10, Remaining: 0, PaymentDate: '2025-03-01T00:00:00' },
          { Id: 902, ProductId: 1500, Name: '10 visits', Count: 10, Remaining: 3, PaymentDate: '2025-03-01T00:00:00', ExpirationDate: '2025-09-01T00:00:00' },
          { Id: 903, ProductId: 1502, Name: 'Unlimited month', Count: 99999, Remaining: 99990 },
        ],
        contracts: [
          { Id: 80, ContractID: 40, ContractName: 'Wellness plan', AutopayStatus: 'Active', StartDate: '2026-01-01T00:00:00', NormalAutoPay: 99 },
          { Id: 81, ContractID: 40, ContractName: 'Wellness plan', AutopayStatus: 'Inactive', StartDate: '2024-01-01T00:00:00', NormalAutoPay: 99 },
        ],
      }],
    })
    const h = mindbodyHoldings(s, '2026-12-15')
    expect(h.bonos).toEqual([{
      ref: 'MB-bono-100001-20260301-10-visits', patientRef: 'MB-100001', name: '10 visits', priceCents: 36000, sessionsTotal: 10, sessionsUsed: 6,
      purchasedAt: '2026-03-01T12:00:00.000Z', expiresAt: '2027-03-01', templateRef: 'MB-pkg-1500', chargeRef: 'MB-sale-1',
    }])
    expect(h.memberships).toHaveLength(1)
    expect(h.memberships[0]).toMatchObject({ name: 'Wellness plan', priceCents: 9900, interval: 'month', intervalCount: 1, status: 'active', startedAt: '2026-01-01T12:00:00.000Z' })
    expect(h.skipped).toEqual({ unlimited: 1, usedUp: 1, expired: 1, ended: 1 })
  })
})
