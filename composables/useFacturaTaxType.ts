import type { Database } from '../types/database.types'
import { facturaTaxType, taxLabel, type FacturaTaxType } from '../utils/facturaTax'

/**
 * Which tax the clinic's facturas carry: IVA, or IGIC in the Canary Islands.
 *
 * Asked of the database (factura_tax_type_of), which is what stamps it on each
 * factura, so a screen never says one thing and the document another. IVA
 * until it answers. For a factura already issued read its own tax_type.
 *
 * The account comes from the caller: the web has it in the account store, the
 * app in its practitioner context.
 */
export function useFacturaTaxType(accountId: () => string | null | undefined) {
  const supabase = useSupabaseClient<Database>()
  const taxType = ref<FacturaTaxType>('iva')
  /** False until the database has answered, for a screen that would warn on the default. */
  const known = ref(false)
  const taxName = computed(() => taxLabel(taxType.value))

  async function refresh() {
    const id = accountId()
    if (!id) return
    const { data } = await supabase.rpc('factura_tax_type_of', { p_account_id: id })
    if (id !== accountId()) return
    taxType.value = facturaTaxType(data)
    known.value = data !== null
  }
  onMounted(() => watch(accountId, refresh, { immediate: true }))

  return { taxType, taxName, known }
}
