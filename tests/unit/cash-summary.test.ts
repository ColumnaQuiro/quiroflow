import { describe, expect, it } from 'vitest'
import { summaryPdf, summaryValueWidth, wrapWords } from '../../mobile/utils/summaryPdf'
import { cashSummaryLines } from '../../utils/cashSummary'

const t = (_en: string, es: string) => es
const label = (k: string) => ({ cash: 'Efectivo', card: 'Tarjeta', credit: 'Crédito en cuenta' })[k] ?? k
const base = {
  paidByMethod: [{ method: 'card', cents: 9000 }, { method: 'cash', cents: 4500 }],
  settledWithoutMoney: [{ method: 'credit', cents: 2000 }],
  bonoSessions: 3,
  expectedCents: 4000,
  differenceCents: null as number | null,
  unprocessed: 0,
}
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ')

describe('cashSummaryLines', () => {
  it('totals only the money that came in, with credit spent listed apart', () => {
    const lines = cashSummaryLines(base, t, label).map((l) => [l.label, plain(l.value)])
    expect(lines).toEqual([
      ['Tarjeta', '90,00 €'],
      ['Efectivo', '45,00 €'],
      ['Total cobrado', '135,00 €'],
      ['Crédito en cuenta (sin dinero)', '20,00 €'],
      ['Sesiones de bono', '3'],
      ['Efectivo que debería haber entrado', '40,00 €'],
    ])
  })
  it('says what was counted and what is missing, over, or adds up', () => {
    const end = (differenceCents: number) => cashSummaryLines({ ...base, differenceCents }, t, label).slice(-2).map((l) => [l.label, plain(l.value)])
    expect(end(-500)).toEqual([['Efectivo contado', '35,00 €'], ['Faltan', '5,00 €']])
    expect(end(250)).toEqual([['Efectivo contado', '42,50 €'], ['Sobran', '2,50 €']])
    expect(end(0)).toEqual([['Efectivo contado', '40,00 €'], ['Cuadra', '0,00 €']])
  })
  it('ends on the visits still to process', () => {
    expect(cashSummaryLines({ ...base, bonoSessions: null, unprocessed: 2 }, t, label).at(-1)).toEqual({ label: 'Visitas sin procesar', value: '2' })
  })
})

describe('summaryPdf', () => {
  it('writes a file whose cross-reference table points at its objects', async () => {
    const file = await summaryPdf({ title: 'Cierre de caja · domingo', sub: 'Clínica Demo', rows: [{ label: 'Total cobrado', value: '135,00 €', strong: true }], note: 'Se dejó el cambio (20 €)' }).text()
    expect(file.startsWith('%PDF-1.4')).toBe(true)
    const xref = Number(/startxref\n(\d+)/.exec(file)![1])
    expect(file.slice(xref, xref + 4)).toBe('xref')
    const offsets = [...file.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]))
    offsets.forEach((o, i) => expect(file.slice(o, o + 7)).toBe(`${i + 1} 0 obj`))
    const stream = /stream\n([\s\S]*?)\nendstream/.exec(file)![1]!
    expect(Number(/\/Length (\d+)/.exec(file)![1])).toBe(stream.length)
    // € is 0x80 in WinAnsi, í is 0xed.
    expect(file).toContain('3133352c30302080')
    expect(file).toContain('436c ed'.replace(' ', ''))
  })
  it('lines values up by their real width', () => {
    expect(summaryValueWidth('1,0', 10)).toBeCloseTo(13.9)
  })
  it('wraps on words', () => {
    expect(wrapWords('uno dos tres\ncuatro', 8)).toEqual(['uno dos', 'tres', 'cuatro'])
  })
})
