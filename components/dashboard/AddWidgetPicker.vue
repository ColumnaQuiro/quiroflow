<script setup lang="ts">
import { OPTIONAL_WIDGETS } from '~/utils/dashboardWidgets'

// What can be added below the Panel's figures. The figures themselves are
// always there, so only the widgets that say something they do not are offered.
const props = defineProps<{ existingTypes: string[] }>()
const emit = defineEmits<{ add: [type: string] }>()

const t = useT()
const store = useAccountStore()
const available = computed(() => OPTIONAL_WIDGETS.filter((w) => !props.existingTypes.includes(w.type) && (!w.ownerOnly || store.isOwner)))
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-line pb-4">
    <p class="mr-2 text-[13px] text-ink-muted2">{{ t('Add a widget', 'Añadir un widget') }}</p>
    <p v-if="available.length === 0" class="text-[13px] text-ink-faint">{{ t('All widgets are already on your dashboard.', 'Todos los widgets ya están en tu panel.') }}</p>
    <template v-else>
      <button
        v-for="w in available"
        :key="w.type"
        type="button"
        class="flex h-8 items-center rounded-ctl px-2.5 text-[13px] font-normal text-ink-500 hover:bg-chip-bg2 hover:text-ink-900 touch:h-11"
        @click="emit('add', w.type)"
      >
        + {{ t(w.label, w.labelEs) }}
      </button>
    </template>
  </div>
</template>
