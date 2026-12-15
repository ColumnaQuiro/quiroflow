// The order a clinic's bonos are offered in, wherever one is sold: the
// patient's Dinero › Vender bono, the checkout, a care plan's renewal. The
// clinic picks it once in Ajustes › Bonos › Orden (accounts.bono_sort,
// 20261215163826_bono_sort_order.sql), for everyone who sells.
//
// Every one of those lists used to be `order by name`. A clinic with 17 bonos
// (15 Dec 2026) found the one it sells most 13th, under eight it never sells.
//
// Not to be confused with utils/bonoOrder.ts, which orders the bonos one
// PATIENT holds.

type Translate = (en: string, es: string) => string

export const BONO_TEMPLATE_SORTS = ['custom', 'sold', 'name', 'price_asc', 'price_desc', 'sessions'] as const
export type BonoTemplateSort = (typeof BONO_TEMPLATE_SORTS)[number]

/** How far back "most sold" looks. */
export const BONO_TEMPLATE_SALES_DAYS = 90

export function isBonoTemplateSort(value: unknown): value is BonoTemplateSort {
  return typeof value === 'string' && (BONO_TEMPLATE_SORTS as readonly string[]).includes(value)
}

export interface OrderableBonoTemplate {
  id: string
  name: string
  session_count: number
  price_cents: number
  position?: number | null
}

export interface BonoTemplateSale {
  package_id: string | null
  package_name: string | null
}

// "BONO FAMILIAR PERSONAL (12 visitas)" and "bono familiar personal (12
// visitas) " are the same bono: case, accents and spacing are how a name was
// typed, not which bono it is.
function nameKey(name: string | null | undefined): string {
  return (name ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * How many of each bono were sold, keyed by template id.
 *
 * A sale names its template by package_id, but an imported one (PracticeHub,
 * Quirocitas) has none, only the name it was sold under: that counts for the
 * template of the same name. A sale matching neither counts for nothing.
 */
export function bonoTemplateSales(templates: readonly OrderableBonoTemplate[], sales: readonly BonoTemplateSale[]): Map<string, number> {
  const ids = new Set(templates.map((t) => t.id))
  const byName = new Map<string, string>()
  for (const t of templates) {
    const key = nameKey(t.name)
    if (key && !byName.has(key)) byName.set(key, t.id)
  }
  const counts = new Map<string, number>()
  for (const s of sales) {
    const id = s.package_id && ids.has(s.package_id) ? s.package_id : byName.get(nameKey(s.package_name))
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true, ignorePunctuation: true })
const byName = (a: OrderableBonoTemplate, b: OrderableBonoTemplate) => collator.compare(a.name, b.name)

/**
 * The bonos in the clinic's order. A tie falls back to the name, so the
 * order never depends on how the database happened to return them.
 *
 * `custom`: by position; bonos never placed (position null, e.g. made after
 * the clinic last dragged) come after the placed ones, by name.
 */
export function sortBonoTemplates<T extends OrderableBonoTemplate>(list: readonly T[], sort: BonoTemplateSort, sales?: ReadonlyMap<string, number>): T[] {
  const sold = (t: T) => sales?.get(t.id) ?? 0
  const placed = (t: T) => (typeof t.position === 'number' ? t.position : Number.MAX_SAFE_INTEGER)
  const compare: Record<BonoTemplateSort, (a: T, b: T) => number> = {
    custom: (a, b) => placed(a) - placed(b),
    sold: (a, b) => sold(b) - sold(a),
    name: byName,
    price_asc: (a, b) => a.price_cents - b.price_cents,
    price_desc: (a, b) => b.price_cents - a.price_cents,
    sessions: (a, b) => a.session_count - b.session_count || a.price_cents - b.price_cents,
  }
  const fn = compare[sort]
  return [...list].sort((a, b) => fn(a, b) || byName(a, b))
}

/** What each order is called in Ajustes › Bonos › Orden, with the line under it. */
export function bonoTemplateSortLabel(sort: BonoTemplateSort, t: Translate): { label: string; hint: string } {
  switch (sort) {
    case 'custom':
      return { label: t('Custom', 'Personalizado'), hint: t('Drag the rows into place', 'Arrastra las filas a su sitio') }
    case 'sold':
      return { label: t('Most sold', 'Más vendidos'), hint: t('Last 90 days, reorders itself', 'Últimos 90 días, se reordena solo') }
    case 'name':
      return { label: t('Name (A–Z)', 'Nombre (A–Z)'), hint: '' }
    case 'price_asc':
      return { label: t('Price, lowest first', 'Precio, de menor a mayor'), hint: '' }
    case 'price_desc':
      return { label: t('Price, highest first', 'Precio, de mayor a menor'), hint: '' }
    case 'sessions':
      return { label: t('Sessions, fewest first', 'Sesiones, de menos a más'), hint: '' }
  }
}

/** True when a bono's name holds every word typed, whatever the case or accents. */
export function bonoTemplateMatches(name: string, query: string): boolean {
  const words = nameKey(query).split(' ').filter(Boolean)
  if (!words.length) return true
  const key = nameKey(name)
  return words.every((w) => key.includes(w))
}
