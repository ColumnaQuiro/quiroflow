<script setup lang="ts">
// What goes on every invoice QuiroFlow issues to the clinic (proposal C):
// four facts, each read from the Stripe customer. Nothing here is edited in
// the app -- QuiroFlow never holds the card or the billing record -- so the
// one link opens Stripe's portal.
const props = defineProps<{
  accountName: string
  name: string | null
  taxId: string | null
  billingEmail: string | null
  address: { line1: string | null; line2: string | null; postalCode: string | null; city: string | null } | null
}>()
defineEmits<{ portal: [] }>()

const t = useT()

const addressLine = computed(() => {
  const a = props.address
  if (!a) return null
  return [a.line1, a.line2, [a.postalCode, a.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null
})
const facts = computed(() => [
  { key: 'name', label: t('Business name', 'Nombre fiscal'), value: props.name ?? props.accountName },
  { key: 'tax-id', label: t('Tax ID (NIF)', 'NIF'), value: props.taxId ?? '—' },
  { key: 'address', label: t('Address', 'Dirección'), value: addressLine.value ?? '—' },
  { key: 'email', label: t('Invoice email', 'Email de las facturas'), value: props.billingEmail ?? '—' },
])
</script>

<template>
  <section class="flex flex-col gap-1.5 rounded-[16px] border border-line bg-surface px-6 py-[22px]" :aria-label="t('Billing details', 'Datos de facturación')" data-cy="subscription-billing-record">
    <h3 class="text-[16px] font-semibold text-ink-900">{{ t('Billing details', 'Datos de facturación') }}</h3>
    <dl>
      <div v-for="f in facts" :key="f.key" class="flex flex-col gap-px border-t border-line-row py-2">
        <dt class="text-[13px] text-ink-muted">{{ f.label }}</dt>
        <dd class="break-words text-[14.5px] text-ink-900">{{ f.value }}</dd>
      </div>
    </dl>
    <div class="pt-1.5">
      <SubscriptionOutboundLink as="button" @click="$emit('portal')">{{ t('Change in Stripe', 'Cambiar en Stripe') }}</SubscriptionOutboundLink>
    </div>
  </section>
</template>
