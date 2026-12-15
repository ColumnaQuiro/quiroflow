import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
// Relative, not ~/utils: the mobile app imports this file too, and inside
// mobile/ ~ is mobile/, where utils/bonoTemplateOrder does not exist.
import { BONO_TEMPLATE_SALES_DAYS, bonoTemplateSales, isBonoTemplateSort, sortBonoTemplates, type BonoTemplateSale, type BonoTemplateSort, type OrderableBonoTemplate } from '../utils/bonoTemplateOrder'

// The clinic's order of bonos (Ajustes › Bonos › Orden), for every list a bono
// is sold from: Dinero › Vender bono (useBillingTemplates), the checkout
// (useVisitCharging) and a care plan's renewal (usePlanRenewal).
//
// Cached at module scope like useBillingTemplates, for the same reason: it is
// the same for every patient and changes only in Settings, which calls
// invalidateBonoTemplateOrder(). "Most sold" needs the last 90 days of sales;
// they are read only while that is the order.
//
// Plain functions taking the client, not a use…() composable: Settings
// invalidates after an await, where a composable can no longer be called.

const sort = ref<BonoTemplateSort>('name')
const sales = ref<BonoTemplateSale[]>([])
let pending: Promise<void> | null = null
let loadedFor: string | null = null
let loadedAt = 0
const MAX_AGE_MS = 5 * 60 * 1000

export async function loadBonoTemplateOrder(supabase: SupabaseClient<Database>, accountId: string | null) {
  if (!accountId) return
  if (loadedFor === accountId && Date.now() - loadedAt < MAX_AGE_MS) return
  if (!pending) {
    pending = (async () => {
      const { data, error } = await supabase.from('accounts').select('bono_sort').eq('id', accountId).maybeSingle()
      // A failed read keeps the order it had (A-Z to begin with) and is not
      // cached: the next list tries again.
      if (error) return
      const next: BonoTemplateSort = isBonoTemplateSort(data?.bono_sort) ? data.bono_sort : 'name'
      let rows: BonoTemplateSale[] = []
      if (next === 'sold') {
        const since = new Date(Date.now() - BONO_TEMPLATE_SALES_DAYS * 24 * 60 * 60 * 1000).toISOString()
        const res = await supabase.from('package_purchases').select('package_id, package_name').gte('purchased_at', since)
        if (res.error) return
        rows = res.data ?? []
      }
      sort.value = next
      sales.value = rows
      loadedFor = accountId
      loadedAt = Date.now()
    })().finally(() => {
      pending = null
    })
  }
  await pending
}

/** The list in the clinic's order, as last loaded. Reactive: read it in a computed. */
export function orderBonoTemplates<T extends OrderableBonoTemplate>(list: readonly T[]): T[] {
  return sortBonoTemplates(list, sort.value, sort.value === 'sold' ? bonoTemplateSales(list, sales.value) : undefined)
}

/** After Settings changes the order or a bono's place: the next list reads it again. */
export function invalidateBonoTemplateOrder() {
  loadedFor = null
}
