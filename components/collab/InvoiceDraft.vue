<script setup lang="ts">
import { bucketConcept, type CollabPerson } from '../../utils/collabMonth'
import { PAY_LINE_LABELS } from '../../composables/usePayMonth'

// The invoice the collaborator would send the clinic, worked out for the
// accountant to check. It is a draft and says so: no number, no factura.
const props = defineProps<{ person: CollabPerson; name: string; month: string; separateOwn: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { t, monthTitle, euros, minus, pct } = useCollabText()
const supabase = useSupabaseClient()
const store = useAccountStore()
const clinic = ref<{ name: string; legal_name: string | null; tax_id: string | null; address: string | null } | null>(null)
onMounted(async () => {
  const { data } = await supabase.from('clinics').select('id, name, legal_name, tax_id, address').eq('account_id', store.accountId!).order('created_at')
  clinic.value = (data ?? []).find((c) => c.tax_id) ?? data?.[0] ?? null
})
const lines = computed(() => [
  ...props.person.buckets.filter((b) => b.activityCents > 0).map((b) => ({ what: bucketConcept(b, props.separateOwn, t, euros), activity: formatMoney(b.activityCents), pct: pct(b.pct), cents: b.commissionCents })),
  ...props.person.otherPay.map((l) => ({ what: t(PAY_LINE_LABELS[l.key]![0], PAY_LINE_LABELS[l.key]![1]), activity: '', pct: l.detail ?? '', cents: l.cents })),
])
</script>

<template>
  <UiModal :title="t('Invoice draft', 'Borrador de factura')" size="lg" cy="invoice-draft" @close="emit('close')">
    <p class="text-[13px] text-ink-muted">{{ t(`${monthTitle(month)} · no number until it is issued`, `${monthTitle(month)} · sin número hasta que se emita`) }}</p>
    <div class="mt-5 grid grid-cols-1 gap-5 text-[14px] text-ink-700 sm:grid-cols-2">
      <div><p class="text-[13px] text-ink-muted">{{ t('From', 'De') }}</p><p class="mt-1 text-ink-900">{{ name }}</p><p>[NIF]</p><p>[{{ t('Address', 'Dirección') }}]</p></div>
      <div><p class="text-[13px] text-ink-muted">{{ t('To', 'Para') }}</p><p class="mt-1 text-ink-900">{{ clinic?.legal_name || clinic?.name }}</p><p>{{ clinic?.tax_id || '[NIF]' }}</p><p>{{ clinic?.address || `[${t('Address', 'Dirección')}]` }}</p></div>
    </div>
    <div class="mt-6 overflow-x-auto">
      <table class="w-full min-w-[460px] text-[14px] tabular-nums">
        <thead><tr class="border-b border-line text-[13px] text-ink-muted">
          <th scope="col" class="py-2.5 pr-3 text-left font-normal">{{ t('Concept', 'Concepto') }}</th><th scope="col" class="py-2.5 pr-3 text-right font-normal">{{ t('Activity', 'Actividad') }}</th><th scope="col" class="py-2.5 pr-3 text-right font-normal">{{ t('Percentage', 'Porcentaje') }}</th><th scope="col" class="py-2.5 text-right font-normal">{{ t('Amount', 'Importe') }}</th>
        </tr></thead>
        <tbody>
          <tr v-for="(l, i) in lines" :key="i" class="border-b border-line-divider text-ink-700" data-cy="invoice-draft-line">
            <th scope="row" class="py-2.5 pr-3 text-left font-normal text-ink-900">{{ l.what }}</th><td class="py-2.5 pr-3 text-right">{{ l.activity }}</td><td class="py-2.5 pr-3 text-right">{{ l.pct }}</td><td class="py-2.5 text-right">{{ formatMoney(l.cents) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="ml-auto mt-3 max-w-[320px]">
      <CollabRow :label="t('Commission', 'Comisión')" :value="formatMoney(person.commissionCents)" />
      <CollabRow v-if="person.irpfCents" :label="t(`Income tax withheld, ${pct(person.irpfPct)}`, `Retención de IRPF, ${pct(person.irpfPct)}`)" :value="minus(person.irpfCents)" />
      <CollabRow :label="t('To pay', 'A pagar')" :value="formatMoney(person.payableCents)" strong cy="invoice-draft-total" />
    </div>
    <p class="mt-5 text-[13px] leading-relaxed text-ink-muted">{{ t('This is a draft to check with the accountant. It is not an official invoice. The accountant confirms whether it carries IVA or is exempt.', 'Es un borrador para revisar con el gestor. No sirve como factura oficial. El IVA o su exención lo confirma el gestor.') }}</p>
    <template #footer><UiBtn @click="emit('close')">{{ t('Close', 'Cerrar') }}</UiBtn></template>
  </UiModal>
</template>
