<script setup lang="ts">
// «Movements» and its two lists, over whichever of them is showing. The
// ledger's own tools go in the slot, at the right end of the line.
const tab = defineModel<'ledger' | 'documents'>({ required: true })
const t = useT()
const tabs = computed(() => [
  { key: 'ledger' as const, label: t('Account ledger', 'Libro de cuenta') },
  { key: 'documents' as const, label: t('Facturas & receipts', 'Facturas y recibos') },
])
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-6 gap-y-1 pb-2">
    <h3 id="money-movements" class="text-[15px] font-medium text-ink-900">{{ t('Movements', 'Movimientos') }}</h3>
    <nav class="flex gap-4" :aria-label="t('Money sections', 'Secciones de dinero')">
      <button
        v-for="item in tabs"
        :key="item.key"
        type="button"
        class="h-9 shrink-0 text-[13px] outline-none focus-visible:shadow-focus touch:h-11"
        :class="tab === item.key ? 'text-ink-900 shadow-[inset_0_-1.5px_0_rgb(var(--color-ink-900))]' : 'text-ink-muted2 hover:text-ink-900'"
        :aria-current="tab === item.key ? 'true' : undefined"
        @click="tab = item.key"
      >
        {{ item.label }}
      </button>
    </nav>
    <div class="ml-auto flex items-center gap-1"><slot /></div>
  </div>
</template>
