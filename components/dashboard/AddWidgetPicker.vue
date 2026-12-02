<script setup lang="ts">
import { WIDGET_REGISTRY } from '~/utils/dashboardWidgets'

const props = defineProps<{ existingTypes: string[] }>()
const emit = defineEmits<{ add: [type: string] }>()

const t = useT()
const store = useAccountStore()
const available = computed(() => WIDGET_REGISTRY.filter((w) => !props.existingTypes.includes(w.type) && (!w.ownerOnly || store.isOwner)))
</script>

<template>
  <div class="mb-3 rounded-card border border-dashed border-line-control bg-surface-subtle px-4 py-3">
    <p class="mb-2 text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Add a widget', 'Añadir un widget') }}</p>
    <p v-if="available.length === 0" class="text-[12.5px] text-ink-muted">{{ t('All widgets are already on your dashboard.', 'Todos los widgets ya están en tu panel.') }}</p>
    <div v-else class="flex flex-wrap gap-2">
      <button
        v-for="w in available"
        :key="w.type"
        type="button"
        class="flex h-8 items-center rounded-pill border border-line-control bg-surface px-3 text-[12.5px] font-normal text-ink-500 hover:border-brand-tintBorder hover:bg-brand-tint hover:text-brand-text touch:h-11"
        @click="emit('add', w.type)"
      >
        + {{ t(w.label, w.labelEs) }}
      </button>
    </div>
  </div>
</template>
