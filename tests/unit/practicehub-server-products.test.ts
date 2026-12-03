import { describe, expect, it } from 'vitest'
import { planPracticeHubProductRows, planProducts, PRACTICEHUB_PRODUCT_TAX_RATE, type PracticeHubProductItem } from '../../utils/practicehubImport/products'
import type { PracticeHubImportContext, PracticeHubSnapshot } from '../../utils/practicehubImport/types'

// PracticeHub's products as the server imports them, from 2.0's
// /billable_items. The rows have the shape the real API sent (read from a
// clinic's copy on 30 Nov 2026); the products are invented.

type Row = Record<string, unknown>

function fakeSupabase(tables: Record<string, Row[]>) {
  let seq = 0
  const from = (table: string) => {
    const rows = () => (tables[table] ??= [])
    const q = { op: 'select', values: undefined as unknown, filters: [] as [string, string, unknown][], range: null as [number, number] | null }
    const match = (r: Row) => q.filters.every(([kind, col, v]) => (kind === 'eq' ? r[col] === v : kind === 'is' ? (r[col] ?? null) === v : true))
    const run = () => {
      if (q.op === 'insert') {
        const added = ([] as Row[]).concat(q.values as Row | Row[]).map((v) => ({ id: `${table}-${++seq}`, ...v }))
        rows().push(...added)
        return { data: added, error: null }
      }
      if (q.op === 'update') {
        const hit = rows().filter(match)
        for (const r of hit) Object.assign(r, q.values)
        return { data: hit, error: null }
      }
      const found = rows().filter(match)
      return { data: q.range ? found.slice(q.range[0], q.range[1] + 1) : found, error: null, count: found.length }
    }
    const b: Record<string, unknown> = {
      select: () => b,
      order: () => b,
      insert: (v: unknown) => { q.op = 'insert'; q.values = v; return b },
      update: (v: unknown) => { q.op = 'update'; q.values = v; return b },
      eq: (col: string, v: unknown) => { q.filters.push(['eq', col, v]); return b },
      is: (col: string, v: unknown) => { q.filters.push(['is', col, v]); return b },
      range: (a: number, z: number) => { q.range = [a, z]; return b },
      then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
    }
    return b
  }
  return { from }
}

const ACCOUNT = 'acc'
const OTHER = 'other-acc'
const t = (en: string) => en
const noop = () => {}
const never = () => false

const item = (id: number, type: string, description: string, amount: string, active: boolean | null = null): PracticeHubProductItem & Row =>
  ({ id, type, description, amount, active, sku: null, taxable: true, tax_id: 1, stock_alert_level: null, modality_id: 1, metadata: {}, sort_order: null, created_at: '2025-03-01T10:00:00Z' })

function items() {
  return [
    item(1, 'service', 'Ajuste quiropráctico', '50.00'),
    item(14, 'product', 'Magnesio 120 cápsulas', '23.99'),
    item(15, 'product', 'Omega 3  180 caps ', '29.99', true),
    item(16, 'product', 'Almohada cervical', '35.00'),
    item(17, 'product', 'Hierro', '19.99', false),
    item(18, 'product', 'Almohada de viaje', '0.00'),
    // The copy repeats a row when the list moved while it was read.
    item(14, 'product', 'Magnesio 120 cápsulas', '23.99'),
  ]
}

function snapshot(list: unknown[] | null = items()): PracticeHubSnapshot {
  return { readAt: '2026-11-30T10:00:00Z', baseUrl: 'https://demo.practicehub.io', lists: list ? { '/billable_items': list } : {} }
}

function clinic(): Record<string, Row[]> {
  return {
    services_products: [
      // Typed in by hand before the import: linked, not doubled, not repriced.
      { id: 'own-pillow', account_id: ACCOUNT, kind: 'product', name: 'almohada  Cervical', price_cents: 3900, tax_rate: 10, external_reference: null },
      // A service of a product's name is not a product.
      { id: 'svc', account_id: ACCOUNT, kind: 'service', name: 'Omega 3 180 caps', price_cents: 0, tax_rate: 0, external_reference: null },
      // Another clinic's import of the same PracticeHub ids: not "already here".
      { id: 'x-14', account_id: OTHER, kind: 'product', name: 'Magnesio 120 cápsulas', price_cents: 2399, tax_rate: 21, external_reference: 'PH-product-14' },
    ],
  }
}

function ctxFor(tables: Record<string, Row[]>): PracticeHubImportContext {
  return { supabase: fakeSupabase(tables) as never, accountId: ACCOUNT, clinicId: 'c1', defaultPhoneCountry: 'ES', t, files: null }
}

const mine = (rows: Row[]) => rows.filter((r) => r.account_id === ACCOUNT && r.kind === 'product')

describe('planPracticeHubProductRows', () => {
  it('creates live products, links a same-named one, and leaves services and retired items behind', () => {
    const plan = planPracticeHubProductRows(items(), [{ id: 'own-pillow', name: 'almohada  Cervical', external_reference: null }])
    expect(plan.create).toEqual([
      { ref: 'PH-product-14', name: 'Magnesio 120 cápsulas', priceCents: 2399 },
      { ref: 'PH-product-15', name: 'Omega 3 180 caps', priceCents: 2999 },
      { ref: 'PH-product-18', name: 'Almohada de viaje', priceCents: 0 },
    ])
    expect(plan.stamp).toEqual([{ id: 'own-pillow', ref: 'PH-product-16', name: 'almohada  Cervical' }])
    expect(plan.retired).toBe(1)
    expect(plan.already).toBe(0)
  })

  it('counts a product already brought as already here, even renamed and even if retired since', () => {
    const plan = planPracticeHubProductRows(items(), [
      { id: 'a', name: 'Magnesio (renamed here)', external_reference: 'PH-product-14' },
      { id: 'b', name: 'Hierro', external_reference: 'PH-product-17' },
    ])
    expect(plan.create.map((p) => p.ref)).toEqual(['PH-product-15', 'PH-product-16', 'PH-product-18'])
    expect(plan.already).toBe(2)
    expect(plan.retired).toBe(0)
  })

  it('lets one hand-typed product be claimed by only one PracticeHub product', () => {
    const plan = planPracticeHubProductRows(
      [item(1, 'product', 'Almohada', '30.00'), item(2, 'product', 'Almohada', '30.00')],
      [{ id: 'own', name: 'Almohada', external_reference: null }],
    )
    expect(plan.stamp.map((s) => s.ref)).toEqual(['PH-product-1'])
    expect(plan.create.map((p) => p.ref)).toEqual(['PH-product-2'])
  })
})

describe('planProducts', () => {
  it('writes the products at 21 % with stock uncounted, links the hand-typed one, and runs again writing nothing', async () => {
    const tables = clinic()
    const plan = await planProducts(ctxFor(tables), snapshot())
    expect(plan.total).toBe(4)
    expect(plan.warnings.join(' ')).toContain('21 % IVA')
    const result = await plan.apply(noop, never)
    expect(result).toEqual({ written: 3, errors: [] })

    const products = mine(tables.services_products!)
    expect(products.map((p) => [p.name, p.price_cents, p.tax_rate, p.stock_units ?? null, p.external_reference])).toEqual([
      ['almohada  Cervical', 3900, 10, null, 'PH-product-16'],
      ['Magnesio 120 cápsulas', 2399, PRACTICEHUB_PRODUCT_TAX_RATE, null, 'PH-product-14'],
      ['Omega 3 180 caps', 2999, PRACTICEHUB_PRODUCT_TAX_RATE, null, 'PH-product-15'],
      ['Almohada de viaje', 0, PRACTICEHUB_PRODUCT_TAX_RATE, null, 'PH-product-18'],
    ])
    // The other clinic's row is untouched.
    expect(tables.services_products!.find((r) => r.id === 'x-14')!.account_id).toBe(OTHER)

    const again = await planProducts(ctxFor(tables), snapshot())
    expect(again.total).toBe(0)
    expect(again.warnings).toEqual([])
    expect(again.stats.find((s) => s.label === 'Already here')!.value).toBe('4')
  })

  it('says a 2.0 key is needed when the copy has no /billable_items, and writes nothing', async () => {
    const tables = clinic()
    const plan = await planProducts(ctxFor(tables), snapshot(null))
    expect(plan.total).toBe(0)
    expect(plan.warnings[0]).toContain('2.0 API')
    expect(await plan.apply(noop, never)).toEqual({ written: 0, errors: [] })
    expect(mine(tables.services_products!)).toHaveLength(1)
  })
})
