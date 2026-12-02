import { describe, it, expect } from 'vitest'
import {
  parsePracticeHubInvoiceList,
  practiceHubInvoiceApiId,
  practiceHubInvoiceDay,
  practiceHubInvoiceNumberOffset,
  practiceHubInvoicePdfPath,
  practiceHubInvoicePdfReference,
  practiceHubInvoicePdfReferenceForInvoice,
  samePracticeHubInvoice,
  samePracticeHubPatientName,
  type PracticeHubImportedInvoice,
} from '../../utils/practicehubWebPages'

// An invoice's original is the PDF PracticeHub's Print button gives, behind a
// sign-in. These are the shapes its Finances > Invoices list returned on
// 26 Nov 2026; names, ids and amounts are made up.
const row = (number: string, webId: string, extra: Record<string, unknown> = {}) => ({
  date: '13th October, 2026',
  status: '<span class="label" style="background:#3c3">Paid</span>',
  type: 0,
  invNumber: `<strong>${number}</strong> <div class="invoice-id hidden">${webId}</div>`,
  patient: 'Lucía Ferrer Soler',
  amount: '46.00',
  bal: '0.00',
  ...extra,
})

describe("PracticeHub's invoice list, as the invoice-originals import reads it", () => {
  it('reads the printed number, the website id, the day, the amount and the patient', () => {
    const { rows, total } = parsePracticeHubInvoiceList({ iTotalRecords: '7241', aaData: [row('7239', 'AbCdEf12GhIj34Kl')] })
    expect(total).toBe(7241)
    expect(rows).toEqual([{ number: 7239, webId: 'AbCdEf12GhIj34Kl', day: '2026-10-13', amountCents: 4600, patient: 'Lucía Ferrer Soler' }])
  })

  it('keeps a voided invoice, which prints no number, and an amount the list leaves out', () => {
    const { rows } = parsePracticeHubInvoiceList({
      aaData: [row('-', 'ZzCdEf12GhIj34K9', { status: 'Void' }), row('1127', 'YyCdEf12GhIj34K8', { amount: 'null', date: '2nd March, 2024' })],
    })
    expect(rows.map((r) => [r.number, r.amountCents, r.day])).toEqual([
      [null, 4600, '2026-10-13'],
      [1127, null, '2024-03-02'],
    ])
  })

  it('drops a row with no website id: there is no way to its PDF', () => {
    expect(parsePracticeHubInvoiceList({ aaData: [{ invNumber: '<strong>12</strong>' }] }).rows).toEqual([])
    expect(parsePracticeHubInvoiceList(null)).toEqual({ rows: [], total: 0 })
  })

  it('asks only for a download, never for invoiceActions.php’s other actions', () => {
    expect(practiceHubInvoicePdfPath('AbCdEf12GhIj34Kl')).toBe('/config/scripts/invoices/invoiceActions.php?id=AbCdEf12GhIj34Kl&action=download&place=internal')
    // A website id is letters and digits; anything else is escaped, not passed through as more parameters.
    expect(practiceHubInvoicePdfPath('x&action=void')).toBe('/config/scripts/invoices/invoiceActions.php?id=x%26action%3Dvoid&action=download&place=internal')
  })

  it('files the original beside the invoice the Ledger step imported', () => {
    expect(practiceHubInvoicePdfReference(7239)).toBe('PH-invoice-pdf-7239')
    expect(practiceHubInvoicePdfReferenceForInvoice('PHI-7239')).toBe('PH-invoice-pdf-7239')
    expect(practiceHubInvoicePdfReferenceForInvoice('INV-0001')).toBeNull()
    expect(practiceHubInvoicePdfReferenceForInvoice(null)).toBeNull()
  })
})

describe('whether a PracticeHub invoice is the one imported under its number', () => {
  const ours: PracticeHubImportedInvoice = {
    patient_id: 'p1',
    invoice_number: 'PHI-7239',
    total_cents: 4600,
    // 23:30 UTC on the 12th is already the 13th in Madrid.
    created_at: '2026-10-12T23:30:00Z',
    patients: { first_name: 'Lucía', last_name: 'Ferrer Soler' },
  }
  const listed = parsePracticeHubInvoiceList({ aaData: [row('7239', 'AbCdEf12GhIj34Kl')] }).rows[0]!

  it('is, when the day as the clinic saw it, the amount and the patient agree', () => {
    expect(practiceHubInvoiceDay(ours.created_at, 'Europe/Madrid')).toBe('2026-10-13')
    expect(samePracticeHubInvoice(listed, ours, 'Europe/Madrid')).toBe(true)
  })

  it('is not, when any of them differs: a PDF filed on the wrong patient hands their invoice to someone else', () => {
    expect(samePracticeHubInvoice(listed, { ...ours, created_at: '2026-10-14T10:00:00Z' }, 'Europe/Madrid')).toBe(false)
    expect(samePracticeHubInvoice(listed, { ...ours, total_cents: 4300 }, 'Europe/Madrid')).toBe(false)
    expect(samePracticeHubInvoice(listed, { ...ours, patients: { first_name: 'Mario', last_name: 'Ferrer Soler' } }, 'Europe/Madrid')).toBe(false)
    expect(samePracticeHubInvoice(listed, { ...ours, patients: null }, 'Europe/Madrid')).toBe(false)
  })

  it('does not hold an amount the list left out against it', () => {
    expect(samePracticeHubInvoice({ ...listed, amountCents: null }, { ...ours, total_cents: 0 }, 'Europe/Madrid')).toBe(true)
  })
})

describe('the same patient, by name', () => {
  it('ignores accents, case and punctuation, and a surname one side left off', () => {
    expect(samePracticeHubPatientName('Maria Jose Garcia', 'María José García Pérez')).toBe(true)
    expect(samePracticeHubPatientName('ANA  LÓPEZ-RUIZ', 'Ana López Ruiz')).toBe(true)
  })

  it('tells different people apart, and never matches an empty name', () => {
    expect(samePracticeHubPatientName('Maria Garcia', 'Mario Garcia')).toBe(false)
    expect(samePracticeHubPatientName('Ana Ana', 'Ana Ruiz')).toBe(false)
    expect(samePracticeHubPatientName('', 'Ana Ruiz')).toBe(false)
  })
})

describe('an English-speaking clinic’s list, read the same way', () => {
  // Shapes from a second clinic's list on 2 Dec 2026, whose staff work in
  // English. The website prints the same English dates and plain amounts for
  // every clinic; what differed was the numbering (below), not the formats.
  // Names, ids and amounts are made up.
  it('reads its dates, amounts and status labels', () => {
    const { rows, total } = parsePracticeHubInvoiceList({
      iTotalRecords: '3374',
      aaData: [
        { date: '10th June, 2024', status: '<span class="label label-success" style="font-size: 14px;">Paid</span>', type: '0', invNumber: '<strong>116</strong><div class="invoice-id hidden">52kmAbCdPn1LaxQo</div>', patient: 'Jamie Okafor', amount: '60.00', bal: '0.00' },
        { date: '30th November, 2026', status: '<span class="label label-success">Paid</span>', type: '0', invNumber: '<strong>3489</strong><div class="invoice-id hidden">KPYzAbCdOxAnWvJb</div>', patient: 'Robin Clarke-Hale', amount: '1274.50', bal: '0.00' },
        // A few rows carry no amount at all, as JSON null rather than the string.
        { date: '1st July, 2026', status: '<span class="label label-default">Void</span>', type: '0', invNumber: '<strong>-</strong><div class="invoice-id hidden">qeKYAbCdRn25oNA3</div>', patient: 'Sam Lee', amount: null, bal: null },
      ],
    })
    expect(total).toBe(3374)
    expect(rows.map((r) => [r.number, r.day, r.amountCents, r.patient])).toEqual([
      [116, '2024-06-10', 6000, 'Jamie Okafor'],
      [3489, '2026-11-30', 127450, 'Robin Clarke-Hale'],
      [null, '2026-07-01', null, 'Sam Lee'],
    ])
  })
})

describe('which invoice here a printed number is', () => {
  const imported = (id: number, patient: [string, string], totalCents: number, createdAt: string): PracticeHubImportedInvoice => ({
    patient_id: `p-${patient[0]}`,
    invoice_number: `PHI-${id}`,
    total_cents: totalCents,
    created_at: createdAt,
    patients: { first_name: patient[0], last_name: patient[1] },
  })
  const listedRow = (number: number | '-', date: string, amount: string, patient: string) =>
    row(String(number), `Web${String(number).replace('-', 'Void').padStart(13, '0')}`, { date, amount, patient })
  const window = (...rows: ReturnType<typeof listedRow>[]) => parsePracticeHubInvoiceList({ aaData: rows }).rows

  // The Ledger step's copies: PHI-<id PracticeHub's API gave the invoice>.
  const ours = [
    imported(1, ['Jamie', 'Okafor'], 6000, '2024-06-10T09:00:00Z'),
    imported(2, ['Robin', 'Clarke'], 9900, '2024-06-10T10:00:00Z'),
    imported(4, ['Jamie', 'Okafor'], 6000, '2024-06-12T09:00:00Z'),
    imported(6, ['Alex', 'Moreno'], 9900, '2024-06-24T16:00:00Z'),
  ]

  it('reads the id from the number the Ledger step imported it under', () => {
    expect(practiceHubInvoiceApiId('PHI-116')).toBe(116)
    expect(practiceHubInvoiceApiId('INV-0001')).toBeNull()
    expect(practiceHubInvoiceApiId(null)).toBeNull()
  })

  it('is the same number for a clinic whose PracticeHub numbering started at 1', () => {
    const listed = window(listedRow(1, '10th June, 2024', '60.00', 'Jamie Okafor'), listedRow(2, '10th June, 2024', '99.00', 'Robin Clarke'), listedRow(4, '12th June, 2024', '60.00', 'Jamie Okafor'))
    expect(practiceHubInvoiceNumberOffset(listed, ours, 'Europe/Madrid')).toBe(0)
  })

  it('runs ahead by the starting number less one, voided invoices and all, for a clinic that started at 116', () => {
    // INV-116 on paper is PHI-1 here. Id 3 was voided: it prints "-" and the
    // invoice after it is still id + 115, not a number further on.
    const listed = window(
      listedRow(116, '10th June, 2024', '60.00', 'Jamie Okafor'),
      listedRow(117, '10th June, 2024', '99.00', 'Robin Clarke'),
      listedRow('-', '11th June, 2024', '45.00', 'Sam Lee'),
      listedRow(119, '12th June, 2024', '60.00', 'Jamie Okafor'),
      listedRow(121, '24th June, 2024', '99.00', 'Alex Moreno'),
    )
    const offset = practiceHubInvoiceNumberOffset(listed, ours, 'Europe/Madrid')
    expect(offset).toBe(115)

    // Looked up the old way, by the printed number, INV-116 met nothing to
    // agree with and every invoice of the clinic was refused.
    expect(ours.find((o) => o.invoice_number === 'PHI-116')).toBeUndefined()
    // With the offset, each row is compared with its own invoice -- and still in full.
    for (const r of listed.filter((l) => l.number !== null)) {
      const match = ours.find((o) => o.invoice_number === `PHI-${r.number! - offset!}`)!
      expect(samePracticeHubInvoice(r, match, 'Europe/Madrid')).toBe(true)
    }
  })

  it('never takes a vote from a row whose patient differs, so the wrong-patient check is not loosened', () => {
    // Same day and amount as PHI-1, someone else's name: no vote, so no offset.
    expect(practiceHubInvoiceNumberOffset(window(listedRow(116, '10th June, 2024', '60.00', 'Maria Okafor')), ours, 'Europe/Madrid')).toBeNull()
    // And a row that lands, by the offset, on an invoice of someone else is refused by the full check.
    const stranger = window(listedRow(117, '10th June, 2024', '99.00', 'Mario Clarke'))[0]!
    expect(samePracticeHubInvoice(stranger, ours[1]!, 'Europe/Madrid')).toBe(false)
  })

  it('says nothing when nothing agrees or two readings tie, so the caller keeps what it knew', () => {
    expect(practiceHubInvoiceNumberOffset([], ours, 'Europe/Madrid')).toBeNull()
    expect(practiceHubInvoiceNumberOffset(window(listedRow(500, '1st May, 2025', '10.00', 'Jamie Okafor')), ours, 'Europe/Madrid')).toBeNull()
    // Jamie paid 60.00 on two days; a row of each day, at numbers that point
    // to opposite invoices, is one vote for 115 and one for 113: a tie.
    const tied = window(listedRow(116, '10th June, 2024', '60.00', 'Jamie Okafor'), listedRow(117, '12th June, 2024', '60.00', 'Jamie Okafor'))
    expect(practiceHubInvoiceNumberOffset(tied, ours, 'Europe/Madrid')).toBeNull()
  })

  it('counts the most votes, not the first, when an odd row agrees with a different invoice', () => {
    const listed = window(
      listedRow(116, '10th June, 2024', '60.00', 'Jamie Okafor'),
      listedRow(117, '10th June, 2024', '99.00', 'Robin Clarke'),
      listedRow(121, '24th June, 2024', '99.00', 'Alex Moreno'),
      // Agrees with PHI-4 at a difference of 196: one vote against three.
      listedRow(200, '12th June, 2024', '60.00', 'Jamie Okafor'),
    )
    expect(practiceHubInvoiceNumberOffset(listed, ours, 'Europe/Madrid')).toBe(115)
  })
})
