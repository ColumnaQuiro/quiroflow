import { formatMoney } from './money'

// The day's cash on paper, line by line: what came in by method, what settled
// a debt without coming in, the bono sessions drawn, the cash there should be
// and what was counted. Totals only, no patient. The web prints it
// (components/calendar/ListCashPanel.vue) and the app shares it as a PDF
// (mobile/pages/cash.vue), from the same lines.

export interface CashSummaryInput {
  paidByMethod: readonly { method: string; cents: number }[]
  settledWithoutMoney: readonly { method: string; cents: number }[]
  /** Null when they could not be read. */
  bonoSessions: number | null
  expectedCents: number
  /** Counted minus expected; null when nothing was counted. */
  differenceCents: number | null
  /** Visits still to process. */
  unprocessed: number
}

export interface CashSummaryLine {
  label: string
  value: string
  strong?: boolean
}

export function cashSummaryLines(c: CashSummaryInput, t: (en: string, es: string) => string, methodLabel: (key: string) => string): CashSummaryLine[] {
  const lines: CashSummaryLine[] = c.paidByMethod.map((m) => ({ label: methodLabel(m.method), value: formatMoney(m.cents) }))
  lines.push({ label: t('Total collected', 'Total cobrado'), value: formatMoney(c.paidByMethod.reduce((sum, m) => sum + m.cents, 0)), strong: true })
  for (const m of c.settledWithoutMoney) lines.push({ label: `${methodLabel(m.method)} (${t('no money', 'sin dinero')})`, value: formatMoney(m.cents) })
  if (c.bonoSessions) lines.push({ label: t('Bono sessions', 'Sesiones de bono'), value: String(c.bonoSessions) })
  lines.push({ label: t('Cash that should have come in', 'Efectivo que debería haber entrado'), value: formatMoney(c.expectedCents), strong: true })
  if (c.differenceCents !== null) {
    lines.push({ label: t('Cash counted', 'Efectivo contado'), value: formatMoney(c.expectedCents + c.differenceCents) })
    lines.push({ label: c.differenceCents === 0 ? t('It adds up', 'Cuadra') : c.differenceCents < 0 ? t('Missing', 'Faltan') : t('Over', 'Sobran'), value: formatMoney(Math.abs(c.differenceCents)), strong: true })
  }
  if (c.unprocessed) lines.push({ label: t('Visits still to process', 'Visitas sin procesar'), value: String(c.unprocessed) })
  return lines
}
