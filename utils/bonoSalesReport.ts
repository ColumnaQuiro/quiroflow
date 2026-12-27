// Reports > Bonos: what each bono sold in a period, for how much, and how many
// of those still have sessions to use. Shared by the web's report and the
// app's, so the two never count differently.
//
// A sale is grouped under the template it was sold from, or under its own
// name when the template has since been removed (package_id is then null) or
// it was imported without one.
export interface BonoSaleRow {
  package_id: string | null
  package_name: string
  sessions_total: number
  sessions_used: number
  is_closed: boolean
  price_cents: number
}
export interface BonoSalesFigures {
  sold: number
  cents: number
  /** Sold in the period and still with sessions left. */
  open: number
  /** Sessions left across them. */
  pending: number
}
export interface BonoSalesLine extends BonoSalesFigures {
  key: string
  name: string
}

/** What bonoSalesLines needs of a purchase. */
export const BONO_SALE_COLUMNS = 'package_id, package_name, sessions_total, sessions_used, is_closed, price_cents'

// A bono still has sessions when it is not closed and not used up.
const left = (p: BonoSaleRow) => (p.is_closed ? 0 : Math.max(0, p.sessions_total - p.sessions_used))

/** Most sold first. `templates` is each current bono's name by id. */
export function bonoSalesLines(rows: BonoSaleRow[], templates: Map<string, string>): BonoSalesLine[] {
  const by = new Map<string, BonoSalesLine>()
  for (const p of rows) {
    const key = p.package_id && templates.has(p.package_id) ? p.package_id : `name:${p.package_name}`
    const name = (p.package_id && templates.get(p.package_id)) || p.package_name
    const line = by.get(key) ?? { key, name, sold: 0, cents: 0, open: 0, pending: 0 }
    line.sold += 1
    line.cents += p.price_cents
    if (left(p) > 0) {
      line.open += 1
      line.pending += left(p)
    }
    by.set(key, line)
  }
  return [...by.values()].sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name))
}

export function bonoSalesTotal(lines: BonoSalesLine[]): BonoSalesFigures {
  return lines.reduce((a, l) => ({ sold: a.sold + l.sold, cents: a.cents + l.cents, open: a.open + l.open, pending: a.pending + l.pending }), { sold: 0, cents: 0, open: 0, pending: 0 })
}
