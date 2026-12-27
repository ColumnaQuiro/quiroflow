import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { dayPdf, textWidth, winAnsiHex, wrapText, type DayPdfWords } from '../../mobile/utils/dayPdf'
import { printDaySheets, type PrintVisit } from '../../utils/calendarPrint'

const visit = (i: number, o: Partial<PrintVisit> = {}): PrintVisit => ({
  id: `v${i}`,
  startsAt: new Date(Date.UTC(2026, 1, 10, 8, i * 15)).toISOString(),
  endsAt: new Date(Date.UTC(2026, 1, 10, 8, i * 15 + 15)).toISOString(),
  practitionerId: 'p1',
  practitionerName: 'Prof. Uno',
  patientName: `Paciente ${i}`,
  shortName: `Paciente ${i}`,
  typeName: 'Ajuste',
  typeColor: null,
  note: null,
  patientNote: null,
  age: null,
  phone: null,
  bono: null,
  owesCents: 0,
  ...o,
})
const words: DayPdfWords = { title: 'Martes 10 de febrero', sub: () => 'Prof. Uno', time: (iso) => iso.slice(11, 16), gap: (a, b) => `${a}-${b}`, empty: 'Sin citas', facts: (v) => v.typeName ?? '', footer: 'Impreso' }
const person = [{ id: 'p1', name: 'Prof. Uno' }]

describe('the day as a PDF', () => {
  it('is a PDF another reader opens, a page for a short day', async () => {
    const pdf = dayPdf(printDaySheets([visit(0), visit(1)], person), words)
    expect((await PDFDocument.load(new TextEncoder().encode(pdf))).getPageCount()).toBe(1)
    expect(pdf).toContain(winAnsiHex('Paciente 1'))
  })

  it('runs a long day onto more pages, and prints an empty one', async () => {
    const long = dayPdf(printDaySheets(Array.from({ length: 60 }, (_, i) => visit(i, { note: 'Nota larga '.repeat(30) })), person), words)
    expect((await PDFDocument.load(new TextEncoder().encode(long))).getPageCount()).toBeGreaterThan(3)
    expect(dayPdf(printDaySheets([], person), words)).toContain(winAnsiHex('Sin citas'))
  })

  it('keeps Spanish letters and the euro, and never breaks on others', () => {
    expect(winAnsiHex('ñÁ€')).toBe('f1c180')
    expect(winAnsiHex('š😀')).toBe('733f')
  })

  it('wraps by width, cutting a word longer than the line', () => {
    const lines = wrapText(`uno dos ${'x'.repeat(200)} tres`, 10, 100)
    expect(lines.every((l) => textWidth(l, 10) <= 100)).toBe(true)
    expect(lines.join('').replace(/\s/g, '')).toBe(`unodos${'x'.repeat(200)}tres`)
  })
})
