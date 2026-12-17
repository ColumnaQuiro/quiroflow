import { formatMoney } from '~/utils/money'
import { practiceHubPriceNameKey, practiceHubServiceCents } from '~/utils/practicehubTypePrices'
import { readAllForAccount } from '~/utils/practicehubImport/appointments'
import type { PracticeHubPlan, PracticeHubStepPlanner } from '~/utils/practicehubImport/types'

// The Products step of a PracticeHub import: what the clinic sells over the
// counter -- supplements, pillows -- into Settings > Products & stock
// (services_products with kind = 'product').
//
// They come from PracticeHub 2.0's /billable_items, the same list that prices
// appointment types: an item there is `type: "product"` or `"service"`, and
// Classic has no such list at all. So a clinic with no 2.0 key saved gets
// nothing here, and the step says so.
//
// What the API gives for a product, read on 30 Nov 2026 across six clinics'
// copies: its name (`description`), its price (`amount`, "23.99"), `active`,
// `sku`, `taxable` and `tax_id`, and `stock_alert_level`. Not its stock, and
// not its tax RATE: `tax_id` points at a tax PracticeHub's API has no list
// for. A product here must carry 4, 10 or 21 % (goods are taxed even when the
// clinic's services are exempt), so each one comes in at 21 %, the general
// rate, and the step says which ones to check -- food supplements are often
// 10 %. Stock is left uncounted: starting it at 0 would refuse every sale
// until someone records a delivery.
//
// Only live products come across. A retired one (`active: false`) is an old
// price or, at one clinic, a bono typed as a product years ago (all nine of
// its "products" were retired bonos and plans), and services_products has
// no archive for it to land in.
//
// Run again, a product found by its "PH-product-<id>" is left exactly as it
// is here, renamed or repriced. One the clinic had already typed in by hand,
// under the same name, is linked to PracticeHub rather than doubled.

export const PRACTICEHUB_PRODUCT_PREFIX = 'PH-product-'

/** The IVA a product comes in at: PracticeHub's API does not say. */
export const PRACTICEHUB_PRODUCT_TAX_RATE = 21

export interface PracticeHubProductItem {
  id: number | string
  type?: string | null
  description: string | null
  amount: string | null
  active?: boolean | null
}

export interface ProductHere { id: string; name: string; external_reference: string | null }

export interface ProductToCreate { ref: string; name: string; priceCents: number }

export interface ProductPlanRows {
  create: ProductToCreate[]
  /** Products already here under the same name, with no PracticeHub reference yet: linked, not changed. */
  stamp: { id: string; ref: string; name: string }[]
  already: number
  retired: number
}

/** What the Products step will write. Pure. */
export function planPracticeHubProductRows(items: PracticeHubProductItem[], here: ProductHere[]): ProductPlanRows {
  const out: ProductPlanRows = { create: [], stamp: [], already: 0, retired: 0 }
  const refsHere = new Set(here.map((p) => p.external_reference).filter(Boolean) as string[])
  // Products typed in by hand, by name: each can be claimed by one PracticeHub product.
  const unlinkedByName = new Map<string, ProductHere[]>()
  for (const p of here) {
    if (p.external_reference) continue
    const key = practiceHubPriceNameKey(p.name)
    unlinkedByName.set(key, [...(unlinkedByName.get(key) ?? []), p])
  }

  const seen = new Set<string>()
  for (const item of items) {
    if (!item || item.type !== 'product') continue
    const ref = `${PRACTICEHUB_PRODUCT_PREFIX}${item.id}`
    // The copy can carry a row twice when the list moved while it was read.
    if (seen.has(ref)) continue
    seen.add(ref)
    const name = (item.description ?? '').replace(/\s+/g, ' ').trim()
    if (!name) continue
    if (refsHere.has(ref)) {
      out.already++
      continue
    }
    if (item.active === false) {
      out.retired++
      continue
    }
    const claimed = unlinkedByName.get(practiceHubPriceNameKey(name))?.shift()
    if (claimed) {
      out.stamp.push({ id: claimed.id, ref, name: claimed.name })
      continue
    }
    out.create.push({ ref, name, priceCents: Math.max(0, practiceHubServiceCents(item.amount) ?? 0) })
  }
  return out
}

/** Products: PracticeHub's over-the-counter products, from 2.0's /billable_items (see above). */
export const planProducts: PracticeHubStepPlanner = async (ctx, snapshot): Promise<PracticeHubPlan> => {
  const { supabase, accountId, t } = ctx
  const nf = new Intl.NumberFormat('es-ES')

  const listed = snapshot.lists['/billable_items'] as PracticeHubProductItem[] | undefined
  if (!listed) {
    return {
      stats: [],
      columns: [],
      rows: [],
      warnings: [t(
        'PracticeHub\'s products are only in its 2.0 API: save a PracticeHub 2.0 API key in Connection, then run this step again.',
        'Los productos de PracticeHub solo están en su API 2.0: guarda una clave de la API 2.0 de PracticeHub en Conexión y vuelve a ejecutar este paso.',
      )],
      total: 0,
      async apply() { return { written: 0, errors: [] } },
    }
  }

  const here = await readAllForAccount<ProductHere>(supabase, accountId, 'services_products', 'id, name, external_reference', (q) => q.eq('kind', 'product'))
  const plan = planPracticeHubProductRows(listed, here)

  const warnings: string[] = []
  if (plan.create.length) {
    warnings.push(t(
      `New products come in at ${PRACTICEHUB_PRODUCT_TAX_RATE} % IVA: PracticeHub's API does not say which rate each one has. Check them in Settings › Products & stock; food supplements are often 10 %.`,
      `Los productos nuevos llegan con un ${PRACTICEHUB_PRODUCT_TAX_RATE} % de IVA: la API de PracticeHub no dice qué tipo tiene cada uno. Revísalos en Ajustes › Productos y stock; los complementos alimenticios suelen ir al 10 %.`,
    ))
    warnings.push(t(
      'Their stock is not counted yet: PracticeHub\'s API does not give it. Turn counting on for a product, and record what is on the shelf, in Settings › Products & stock.',
      'Su stock aún no se cuenta: la API de PracticeHub no lo da. Activa el recuento de un producto, y anota lo que hay en la estantería, en Ajustes › Productos y stock.',
    ))
  }

  return {
    stats: [
      { label: t('New products', 'Productos nuevos'), value: nf.format(plan.create.length), tone: 'good' },
      { label: t('Already here', 'Ya aquí'), value: nf.format(plan.already + plan.stamp.length) },
      { label: t('Retired in PracticeHub', 'Retirados en PracticeHub'), value: nf.format(plan.retired) },
    ],
    columns: [
      { key: 'name', label: t('Product', 'Producto') },
      { key: 'price', label: t('Price, IVA incl.', 'Precio, IVA incl.') },
      { key: 'action', label: t('Action', 'Acción') },
    ],
    rows: [
      ...plan.create.map((p) => ({ name: p.name, price: formatMoney(p.priceCents), action: t('Create', 'Crear') })),
      ...plan.stamp.map((p) => ({ name: p.name, price: '', action: t('Link to the one already here', 'Enlazar con el que ya hay') })),
    ],
    warnings,
    total: plan.create.length + plan.stamp.length,
    async apply(progress, shouldStop) {
      const errors: string[] = []
      let written = 0
      let done = 0
      if (plan.create.length && !shouldStop()) {
        const { data, error } = await supabase
          .from('services_products')
          .insert(plan.create.map((p) => ({
            account_id: accountId,
            kind: 'product',
            name: p.name,
            price_cents: p.priceCents,
            tax_rate: PRACTICEHUB_PRODUCT_TAX_RATE,
            stock_units: null,
            min_stock: null,
            external_reference: p.ref,
          })))
          .select('id')
        if (error) errors.push(t(`The products were not saved: ${error.message}`, `Los productos no se guardaron: ${error.message}`))
        else written += data?.length ?? 0
        progress((done += plan.create.length))
      }
      for (const s of plan.stamp) {
        if (shouldStop()) return { written, errors }
        const { error } = await supabase.from('services_products').update({ external_reference: s.ref }).eq('id', s.id).eq('account_id', accountId).is('external_reference', null)
        if (error) errors.push(t(`"${s.name}" could not be linked to PracticeHub: ${error.message}`, `«${s.name}» no se pudo enlazar con PracticeHub: ${error.message}`))
        progress((done += 1))
      }
      return { written, errors }
    },
  }
}
