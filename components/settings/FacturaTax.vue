<script setup lang="ts">
import type { TablesUpdate } from '~/types/database.types'
import { EXEMPTION_CODES, GENERAL_TAX_RATE, TAX_RATES, exemptionClause, facturaTaxType, taxLabel, type FacturaTaxType } from '~/utils/facturaTax'
import { clinicIsCanary } from '~/utils/subscriptionTax'

// Settings > Facturación: the tax on the clinic's facturas. The page saves it,
// so its «Guardado» covers this too.
const props = defineProps<{ save: (update: TablesUpdate<'accounts'>) => Promise<boolean> }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()

// --- IVA or IGIC ----------------------------------------------------------------
// Which of the two: the fiscal address decides until somebody chooses
// (factura_tax_type_of), and choosing here wins over it.
//
// ColumnaQuiro's services are exempt (art. 20.Uno.3, cause E1), which is the
// default; a clinic that is not exempt sets a rate. Applies to facturas issued
// from now on -- each factura stores its own rate and cause.
const taxMode = ref<'exempt' | 'taxed'>('exempt')
const exemptionCode = ref('E1')
const taxRate = ref('21')
const taxType = ref<FacturaTaxType>('iva')
const taxTypeChosen = ref(false)
const addressTaxType = ref<FacturaTaxType>('iva')
const taxRateBp = computed(() => Math.round(Number(String(taxRate.value).replace(',', '.')) * 100))
const taxError = computed(() => {
  if (taxMode.value !== 'taxed') return ''
  const bp = taxRateBp.value
  if (taxType.value === 'igic') {
    // 21 is what someone coming from IVA leaves here, and no IGIC rate.
    const rates = TAX_RATES.igic.filter((r) => r > 0)
    const list = rates.map((r) => String(r).replace('.', ',')).join(' · ')
    return rates.some((r) => r * 100 === bp) ? '' : t(`The IGIC rates are ${list}.`, `Los tipos de IGIC son ${list}.`)
  }
  return Number.isFinite(bp) && bp > 0 && bp <= 3000 ? '' : t('The IVA rate is a percentage between 0 and 30, e.g. 21.', 'El tipo de IVA es un porcentaje entre 0 y 30, p. ej. 21.')
})

async function saveTax() {
  if (taxError.value) return
  // Exempt: rate 0 and the cause, which the factura has to cite. Taxed: the
  // rate, and no cause -- facturas_tax_coherent_check refuses both at once.
  // Written with the rate and the cause, which only mean something with it.
  // IVA nobody chose, where the address says IVA too, stays unchosen, so the
  // address keeps deciding.
  const writeType = taxTypeChosen.value || taxType.value === 'igic' || taxType.value !== addressTaxType.value
  await props.save({
    ...(writeType ? { factura_tax_type: taxType.value } : {}),
    factura_tax_rate_bp: taxMode.value === 'taxed' ? taxRateBp.value : 0,
    factura_tax_exemption_code: taxMode.value === 'exempt' ? exemptionCode.value : null,
  })
}
function setTaxMode(m: 'exempt' | 'taxed') {
  if (taxMode.value === m) return
  taxMode.value = m
  saveTax()
}
function setTaxType(type: FacturaTaxType) {
  if (taxType.value === type) return
  taxType.value = type
  taxTypeChosen.value = true
  // A rate or a cause of the other tax says nothing under this one.
  taxRate.value = String(GENERAL_TAX_RATE[type])
  if (!EXEMPTION_CODES[type].includes(exemptionCode.value)) exemptionCode.value = 'E1'
  saveTax()
}

const loading = ref(true)
onMounted(async () => {
  const [{ data }, { data: inForce }, { data: fiscal }] = await Promise.all([
    supabase.from('accounts').select('factura_tax_type, factura_tax_rate_bp, factura_tax_exemption_code').eq('id', store.accountId!).maybeSingle(),
    supabase.rpc('factura_tax_type_of', { p_account_id: store.accountId! }),
    supabase.from('clinics').select('address, country, timezone').order('created_at').limit(1).maybeSingle(),
  ])
  taxType.value = facturaTaxType(inForce)
  taxTypeChosen.value = !!data?.factura_tax_type
  addressTaxType.value = fiscal && clinicIsCanary(fiscal) ? 'igic' : 'iva'
  if (data) {
    taxMode.value = data.factura_tax_exemption_code || !data.factura_tax_rate_bp ? 'exempt' : 'taxed'
    exemptionCode.value = data.factura_tax_exemption_code ?? 'E1'
    taxRate.value = data.factura_tax_rate_bp ? String(data.factura_tax_rate_bp / 100).replace('.', ',') : String(GENERAL_TAX_RATE[taxType.value])
  }
  loading.value = false
})

const row = 'flex min-h-[56px] items-center gap-4 border-t border-line-row py-2'
const h2 = 'text-[16px] font-medium text-ink-900'
const hint = 'text-[13px] leading-snug text-ink-500'
</script>

<template>
  <UiSkeleton v-if="loading" class="h-32 w-full rounded-ctl" />
  <section v-else id="tax" aria-labelledby="h-tax" class="scroll-mt-4" data-cy="factura-tax">
    <h3 id="h-tax" :class="[h2, 'flex items-center gap-1.5 pb-3']">
      {{ taxLabel(taxType) }}
      <span
        class="inline-flex h-[22px] w-[22px] items-center justify-center rounded-ctl text-ink-faint3"
        tabindex="0"
        role="img"
        :aria-label="t('Applies to new facturas; those already issued do not change.', 'Se aplica a las facturas nuevas; las ya emitidas no cambian.')"
        :title="t('Applies to new facturas; those already issued do not change.', 'Se aplica a las facturas nuevas; las ya emitidas no cambian.')"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.01" /></svg>
      </span>
    </h3>
    <div :class="[row, 'flex-wrap gap-y-2']">
      <span class="flex min-w-[200px] flex-1 flex-col gap-0.5">
        <span class="text-[14.5px] text-ink-900">{{ t('Tax', 'Impuesto') }}</span>
        <span v-if="taxType !== addressTaxType" class="text-[13px] text-warning-text" data-cy="tax-type-warning">{{
          addressTaxType === 'igic'
            ? t('Your fiscal address is in the Canary Islands, where the tax is IGIC.', 'Vuestra dirección fiscal está en Canarias, donde se aplica el IGIC.')
            : t('Your fiscal address is not in the Canary Islands, where IGIC applies.', 'Vuestra dirección fiscal no está en Canarias, que es donde se aplica el IGIC.')
        }}</span>
        <span v-else :class="hint">{{ t('From the postcode of your fiscal address: IGIC in the Canary Islands, IVA elsewhere.', 'Según el código postal de la dirección fiscal: IGIC en Canarias, IVA en el resto.') }}</span>
      </span>
      <span class="inline-flex rounded-[9px] bg-chip-bg p-[3px]" v-glide role="radiogroup" :aria-label="t('Tax', 'Impuesto')">
        <button
          v-for="type in ['iva' as const, 'igic' as const]"
          :key="type"
          type="button"
          role="radio"
          :aria-checked="taxType === type"
          :data-cy="`tax-type-${type}`"
          class="h-[30px] touch:h-11 rounded-[7px] px-3.5 text-[14px]"
          :class="taxType === type ? 'bg-surface font-medium text-ink-900' : 'text-ink-500'"
          @click="setTaxType(type)"
        >{{ taxLabel(type) }}</button>
      </span>
    </div>
    <div :class="row">
      <span class="flex-1 text-[14.5px] text-ink-900">{{ t('Facturas are', 'Las facturas van') }}</span>
      <span class="inline-flex rounded-[9px] bg-chip-bg p-[3px]" v-glide role="radiogroup" :aria-label="taxType === 'iva' ? t('IVA treatment', 'Tratamiento del IVA') : t('IGIC treatment', 'Tratamiento del IGIC')">
        <button
          v-for="m in [{ v: 'exempt' as const, label: t('Exempt', 'Exentas'), cy: 'tax-exempt' }, { v: 'taxed' as const, label: taxType === 'iva' ? t('With IVA', 'Con IVA') : t('With IGIC', 'Con IGIC'), cy: 'tax-taxed' }]"
          :key="m.v"
          type="button"
          role="radio"
          :aria-checked="taxMode === m.v"
          :data-cy="m.cy"
          class="h-[30px] touch:h-11 rounded-[7px] px-3.5 text-[14px]"
          :class="taxMode === m.v ? 'bg-surface font-medium text-ink-900' : 'text-ink-500'"
          @click="setTaxMode(m.v)"
        >{{ m.label }}</button>
      </span>
    </div>
    <label v-if="taxMode === 'exempt'" :class="[row, 'flex-wrap gap-y-2 border-b']">
      <span class="flex min-w-[200px] flex-1 flex-col gap-0.5">
        <span class="text-[14.5px] text-ink-900">{{ t('Reason for the exemption', 'Motivo de la exención') }}</span>
        <span :class="hint">{{ taxType === 'iva' ? t('Health care by a registered professional is exempt.', 'La asistencia de un profesional sanitario colegiado está exenta.') : t('Health care by a recognised health professional is exempt. Confirm with your accountant that yours is.', 'La asistencia de un profesional sanitario reconocido por la ley está exenta. Confirma con tu gestoría que es vuestro caso.') }}</span>
      </span>
      <UiSelect v-model="exemptionCode" data-cy="tax-exemption-code" class="w-full max-w-[330px]" @change="saveTax">
        <option v-for="code in EXEMPTION_CODES[taxType]" :key="code" :value="code">{{ code }} · {{ exemptionClause(code, taxType) }}</option>
      </UiSelect>
    </label>
    <label v-else :class="[row, 'border-b']">
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="text-[14.5px] text-ink-900">{{ taxType === 'iva' ? t('IVA rate', 'Tipo de IVA') : t('IGIC rate', 'Tipo de IGIC') }}</span>
        <span v-if="taxError" class="text-[13px] text-danger-text" data-cy="tax-error">{{ taxError }}</span>
        <span v-else :class="hint">{{ t('Prices already include it: the factura splits what was paid into base and cuota.', 'Los precios ya lo incluyen: la factura separa lo pagado en base y cuota.') }}</span>
      </span>
      <span class="flex items-center gap-2 text-[14px] text-ink-500">
        <UiInput v-model="taxRate" type="text" inputmode="decimal" data-cy="tax-rate" :aria-label="taxType === 'iva' ? t('IVA rate (%)', 'Tipo de IVA (%)') : t('IGIC rate (%)', 'Tipo de IGIC (%)')" :invalid="!!taxError" class="w-20 text-right" @change="saveTax" />
        %
      </span>
    </label>
  </section>
</template>
