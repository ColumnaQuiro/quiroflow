<script setup lang="ts">
// How the money went back: the clinic's own payment methods, one tap.
// Starts on the method the payment came in by, when the clinic still has it.
// Not direct debit: what is recorded here already went back by hand, and money
// GoCardless collected is returned through GoCardless («Reembolsar»).
const props = defineProps<{ paidWith?: string | null }>()
const model = defineModel<string>()
const t = useT()
const { methods: all, ensureLoaded } = usePaymentMethods()
const methods = computed(() => all.value.filter((m) => m.key !== 'direct_debit'))
onMounted(async () => {
  await ensureLoaded()
  if (model.value && methods.value.some((m) => m.key === model.value)) return
  model.value = methods.value.some((m) => m.key === props.paidWith) ? props.paidWith! : methods.value[0]?.key
})
</script>

<template>
  <div role="group" :aria-label="t('How it was returned', 'Cómo se ha devuelto')" class="mt-2 flex flex-wrap gap-1.5">
    <button
      v-for="m in methods"
      :key="m.key"
      type="button"
      :aria-pressed="model === m.key"
      :data-cy="`refund-method-${m.key}`"
      class="h-8 rounded-ctl border px-3 text-[13px] touch:h-11"
      :class="model === m.key ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line-control bg-surface text-ink-600 hover:bg-surface-subtle'"
      @click="model = m.key"
    >
      {{ m.name }}
    </button>
  </div>
</template>
