<script setup lang="ts">
import { STEP_GROUPS, STEP_TYPES, say } from '~/utils/automationCatalog'

// The menu behind a "+": every kind of step, grouped, with a search. Lead
// steps are offered only in a lead automation, and without Growth they are
// shown locked rather than hidden, so it is clear what Growth adds.

const props = defineProps<{ isLead: boolean; hasGrowth: boolean }>()
const emit = defineEmits<{ pick: [type: string]; close: [] }>()
const t = useT()

const query = ref('')
const input = ref<HTMLInputElement | null>(null)
onMounted(() => input.value?.focus())

const groups = computed(() => {
  const q = query.value.trim().toLowerCase()
  return STEP_GROUPS.map((g) => ({
    ...g,
    items: STEP_TYPES.filter((s) => s.group === g.key)
      .filter((s) => !s.leadOnly || props.isLead)
      .filter((s) => !q || `${say(t, s.label)} ${say(t, s.hint)}`.toLowerCase().includes(q)),
  })).filter((g) => g.items.length > 0)
})

function pick(type: string, locked: boolean) {
  if (!locked) emit('pick', type)
}
</script>

<template>
  <div role="menu" :aria-label="t('Add a step', 'Añadir un paso')" class="flex max-h-[min(560px,72vh)] w-[340px] flex-col overflow-hidden rounded-[14px] border border-line bg-surface shadow-popover" data-test="add-step-menu" @keydown.esc="emit('close')">
    <label class="flex items-center gap-2 border-b border-line-row px-3.5">
      <svg class="h-4 w-4 shrink-0 text-ink-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input
        ref="input"
        v-model="query"
        type="search"
        autocomplete="off"
        name="search"
        data-1p-ignore
        data-lpignore="true"
        :placeholder="t('Search for a step', 'Buscar un paso')"
        :aria-label="t('Search for a step', 'Buscar un paso')"
        class="h-11 w-full border-0 bg-transparent text-[14.5px] text-ink-900 placeholder:text-ink-muted focus:outline-none"
      >
    </label>
    <div class="min-h-0 touch-pan-y overflow-y-auto overscroll-contain p-2">
      <template v-for="g in groups" :key="g.key">
        <span class="block px-2.5 pb-1 pt-2.5 text-[13px] text-ink-muted">{{ say(t, g.label) }}</span>
        <button
          v-for="s in g.items"
          :key="s.type"
          type="button"
          role="menuitem"
          class="flex w-full items-start gap-3 rounded-[10px] px-2.5 py-2 text-left touch:min-h-11"
          :class="s.leadOnly && !hasGrowth ? 'cursor-not-allowed opacity-50' : 'hover:bg-surface-subtle focus-visible:bg-surface-subtle focus-visible:outline-none'"
          :aria-disabled="s.leadOnly && !hasGrowth"
          :data-test="`add-step-${s.type}`"
          @click="pick(s.type, !!s.leadOnly && !hasGrowth)"
        >
          <AutomationsChannelIcon :type="s.type" :size="17" decorative class="mt-0.5" />
          <span class="flex min-w-0 flex-col">
            <span class="text-[14.5px] text-ink-900">{{ say(t, s.label) }}<span v-if="s.leadOnly && !hasGrowth" class="text-ink-muted"> · Growth</span></span>
            <span class="text-[13px] text-ink-muted">{{ say(t, s.hint) }}</span>
          </span>
        </button>
      </template>
      <p v-if="groups.length === 0" class="px-2.5 py-3 text-[13px] text-ink-muted">{{ t('No step matches.', 'Ningún paso coincide.') }}</p>
    </div>
  </div>
</template>
