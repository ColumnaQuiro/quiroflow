<script setup lang="ts">
// The foot of the agenda while visits are being placed on it: the dates
// chosen so far, each with its way out, and the one button that books them
// all. The agenda above stays live, so the next tap adds another date.
defineProps<{
  picks: { key: string; label: string }[]
  cta: string
  disabled?: boolean
  /** Said over the button: a time that is blocked or out of hours. */
  warning?: string | null
}>()
const emit = defineEmits<{ remove: [index: number]; options: []; book: [] }>()
const t = useT()
</script>

<template>
  <div class="shrink-0 border-t border-line bg-surface pb-3 pt-2 short:pr-[env(safe-area-inset-right)]" data-cy="place-picks">
    <p class="px-4 text-[13px] text-ink-muted">{{ picks.length === 1 ? t('1 date chosen · tap another time to add it', '1 fecha elegida · toca otro hueco para añadirlo') : t(`${picks.length} dates chosen`, `${picks.length} fechas elegidas`) }}</p>
    <ul class="flex overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <li v-for="(p, i) in picks" :key="p.key" class="flex shrink-0 items-center" :class="i ? 'ml-3 border-l border-line pl-3' : ''" data-cy="place-pick">
        <span class="whitespace-nowrap text-[15px] tabular-nums text-ink-900 first-letter:uppercase">{{ p.label }}</span>
        <button type="button" class="-mr-2 flex h-11 w-11 items-center justify-center text-ink-muted" :aria-label="t(`Remove ${p.label}`, `Quitar ${p.label}`)" data-cy="place-pick-remove" @click="emit('remove', i)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </li>
    </ul>
    <p v-if="warning" role="status" class="px-4 pb-2 text-[13px] text-warning-text" data-cy="place-picks-warning">{{ warning }}</p>
    <div class="flex gap-2 px-4">
      <AppButton data-cy="place-picks-options" @click="emit('options')">{{ t('Options', 'Opciones') }}</AppButton>
      <AppButton variant="primary" class="min-w-0 flex-1" :disabled="disabled" data-cy="place-picks-book" @click="emit('book')"><span class="truncate">{{ cta }}</span></AppButton>
    </div>
  </div>
</template>
