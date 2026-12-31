// The database an importer's plan is tested against: every read of a table is
// answered with the rows given for it, whatever the filters, and every write
// is recorded. An insert hands back its rows with an id, as `.select()` does.

export interface FakeWrite { table: string; op: string; values: unknown }

type Row = Record<string, unknown>

/** What production's constraints refuse, this refuses: the whole insert, as Postgres does. */
function refused(table: string, rows: Row[]): string | null {
  if (table === 'package_purchases' && rows.some((r) => r.invoice_id != null)) {
    return 'new row for relation "package_purchases" violates check constraint "package_purchases_no_sale_invoice"'
  }
  return null
}

export function importFakeSupabase(tables: Record<string, unknown[]>, writes: FakeWrite[] = []): any {
  const answer = (table: string, op: string, values: unknown) => {
    if (op === 'select') return { data: tables[table] ?? [], error: null, count: (tables[table] ?? []).length }
    const rows = [values].flat() as Row[]
    const message = refused(table, rows)
    if (message) return { data: null, error: { message } }
    writes.push({ table, op, values })
    return { data: op === 'insert' ? rows.map((r, i) => ({ id: `${table}-${i + 1}`, ...r })) : [], error: null }
  }
  const chain = (table: string, op = 'select', values?: unknown): any => new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === 'then') return (ok: (v: unknown) => void) => ok(answer(table, op, values))
      if (prop === 'update' || prop === 'insert') return (v: unknown) => chain(table, prop, v)
      if (prop === 'single' || prop === 'maybeSingle') return () => Promise.resolve({ data: null, error: null })
      return () => chain(table, op, values)
    },
  })
  return { from: (table: string) => chain(table) }
}
