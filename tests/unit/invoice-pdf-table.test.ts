import { describe, expect, it } from 'vitest'
import { generateInvoicePdf, type InvoiceDocumentData } from '../../server/utils/invoiceData'

// The lines of a receipt used to advance by a fixed height and never turn the
// page: a description that wrapped was printed under the next one, and every
// cell past the bottom opened a page of its own -- 45 lines made 53 pages.
function receipt(lines: number, description: string): InvoiceDocumentData {
  return {
    accountId: 'account',
    patientId: 'patient',
    invoiceNumber: 'INV-0042',
    createdAt: '2026-10-24T10:00:00Z',
    timeZone: 'Europe/Madrid',
    totalCents: 2700 * lines,
    paidCents: 2700 * lines,
    balanceDueCents: 0,
    lineItems: Array.from({ length: lines }, () => ({ description, quantity: 1, price_cents: 2700 })),
    patient: { firstName: 'Marta', lastName: 'Ejemplo', email: null, address: null, city: null, postalCode: null, country: null, nationalId: null },
    clinic: { name: 'Clínica Demo', legalName: null, address: null, taxId: null, footerText: null },
    logoBuffer: null,
    nextAppointmentDate: null,
    hideNextVisit: false,
  }
}

const LONG = 'Ajuste quiropráctico con una descripción larga que ocupa más de un renglón en el documento impreso'

async function pages(data: InvoiceDocumentData): Promise<number> {
  const pdf = await generateInvoicePdf(data)
  return pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g)?.length ?? 0
}

describe('The lines of a receipt PDF', () => {
  it('keep a short receipt on one page', async () => {
    expect(await pages(receipt(3, 'Ajuste'))).toBe(1)
  })

  it('turn the page once when they do not fit, however many cells they have', async () => {
    expect(await pages(receipt(45, 'Ajuste'))).toBe(2)
    expect(await pages(receipt(45, LONG))).toBe(3)
  })

  it('take the room their description needs', async () => {
    // 28 wrapped lines used to fit on the first page, one over another.
    expect(await pages(receipt(28, LONG))).toBe(2)
  })
})
