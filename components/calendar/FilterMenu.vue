<script setup lang="ts">
import type { StageFilter } from '../../utils/appointmentStage'
import { FILTER_DOT_CLASS } from '../../composables/useAppointmentStage'

// The calendar's filter: a funnel in the toolbar's second row, beside the
// privacy eye and "Cerrar caja" (canvas "Ajustes del calendario: versión
// simple", option B, 6 Dec 2026). It holds what decides WHICH visits are on
// screen, so the settings panel only says HOW they look:
//
//   - the day's counts (sin confirmar, sin procesar, deben…), each one a
//     filter that dims the rest -- they used to be chips under the grid;
//   - "Ver también": cancelled, no-show, rescheduled and deleted visits, all
//     read the same way round (on = shown), where the settings had four
//     switches each worded its own way.
//
// With a filter on, the funnel becomes a pill with its name and count; its ×
// takes it off.

export type ShowKey = 'cancelled' | 'noShows' | 'rescheduled' | 'deleted'

const props = defineProps<{
  /** Every count, in the toolbar's order, with how many visits on screen match. */
  items: { key: StageFilter; n: number; label: string }[]
  /** All visits on screen, and their noun ("citas hoy"), for the first row. */
  total: number
  totalLabel: string
  active: StageFilter | null
  show: Record<ShowKey, boolean>
}>()
const emit = defineEmits<{ pick: [key: StageFilter | null]; toggleShow: [key: ShowKey] }>()
const t = useT()

const open = ref(false)
const root = ref<HTMLElement | null>(null)
function onDocPointer(e: PointerEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('pointerdown', onDocPointer))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointer))

const BEFORE = new Set<StageFilter>(['pending', 'resched'])
const before = computed(() => props.items.filter((i) => BEFORE.has(i.key)))
const during = computed(() => props.items.filter((i) => !BEFORE.has(i.key)))
const activeItem = computed(() => props.items.find((i) => i.key === props.active) ?? null)
const showRows = computed<{ key: ShowKey; label: string }[]>(() => [
  { key: 'cancelled', label: t('Cancelled', 'Canceladas') },
  { key: 'noShows', label: t('No-shows', 'No vino') },
  { key: 'rescheduled', label: t('Rescheduled', 'Reprogramadas') },
  { key: 'deleted', label: t('Deleted', 'Eliminadas') },
])
const capitalise = (s: string) => s.charAt(0).toLocaleUpperCase('es') + s.slice(1)

function pick(key: StageFilter | null) {
  emit('pick', key)
  open.value = false
}
</script>

<template>
  <div ref="root" class="relative shrink-0" @keydown.esc="open = false">
    <button
      v-if="activeItem"
      type="button"
      class="flex h-[30px] items-center gap-1.5 rounded-pill bg-brand-tint pl-2.5 pr-1 text-[12.5px] text-brand-text touch:h-11"
      :aria-expanded="open"
      aria-haspopup="menu"
      data-cy="day-filter-active"
      @click="open = !open"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
      {{ capitalise(activeItem.label) }} · {{ activeItem.n }}
      <span
        role="button"
        tabindex="0"
        class="flex h-5 w-5 items-center justify-center rounded-full hover:bg-brand/10"
        :aria-label="t('Remove the filter', 'Quitar el filtro')"
        data-cy="day-filter-clear"
        @click.stop="pick(null)"
        @keydown.enter.stop.prevent="pick(null)"
      ><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg></span>
    </button>
    <button
      v-else
      type="button"
      class="flex h-8 w-8 items-center justify-center rounded-ctl text-ink-700 hover:bg-surface-subtle touch:h-11 touch:w-11"
      :class="open ? 'bg-surface-subtle' : ''"
      :title="t('Filter visits', 'Filtrar citas')"
      :aria-label="t('Filter visits', 'Filtrar citas')"
      :aria-expanded="open"
      aria-haspopup="menu"
      data-cy="day-filter-menu"
      @click="open = !open"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
    </button>

    <div
      v-if="open"
      role="menu"
      class="absolute right-0 top-[calc(100%+6px)] z-40 w-[280px] rounded-card border border-line bg-surface p-1.5 text-[13px] text-ink-800 shadow-popover"
      data-cy="day-filter-popover"
    >
      <button type="button" role="menuitemradio" :aria-checked="!active" class="flex h-[34px] w-full items-center gap-2.5 rounded-ctl px-2.5 text-left touch:h-11" :class="!active ? 'bg-brand-tint text-brand-text' : 'hover:bg-surface-subtle'" data-cy="day-filter-all" @click="pick(null)">
        <span class="flex-1">{{ capitalise(totalLabel) }}</span>
        <span class="tabular-nums text-[12.5px]" :class="!active ? '' : 'text-ink-muted'" data-cy="day-counts-total">{{ total }}</span>
      </button>
      <template v-for="group in [{ key: 'before', label: t('Before the visit', 'Antes de la visita'), rows: before }, { key: 'during', label: t('On the day', 'El día de la visita'), rows: during }]" :key="group.key">
        <div v-if="group.rows.length" class="px-2.5 pb-1 pt-2.5 text-[11px] font-medium uppercase tracking-[.06em] text-ink-muted">{{ group.label }}</div>
        <button
          v-for="i in group.rows"
          :key="i.key"
          type="button"
          role="menuitemradio"
          :aria-checked="active === i.key"
          class="flex h-[34px] w-full items-center gap-2.5 rounded-ctl px-2.5 text-left touch:h-11"
          :class="active === i.key ? 'bg-brand-tint text-brand-text' : 'hover:bg-surface-subtle'"
          :data-cy="`day-filter-${i.key}`"
          @click="pick(i.key)"
        >
          <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="FILTER_DOT_CLASS[i.key]" aria-hidden="true" />
          <span class="flex-1">{{ capitalise(i.label) }}</span>
          <span class="tabular-nums text-[12.5px]" :class="active === i.key ? '' : 'text-ink-muted'">{{ i.n }}</span>
        </button>
      </template>
      <div class="mx-1 my-1.5 h-px bg-line-divider" />
      <div class="px-2.5 pb-1 pt-1 text-[11px] font-medium uppercase tracking-[.06em] text-ink-muted">{{ t('Also show', 'Ver también') }}</div>
      <button
        v-for="r in showRows"
        :key="r.key"
        type="button"
        role="menuitemcheckbox"
        :aria-checked="show[r.key]"
        class="flex h-[34px] w-full items-center gap-2.5 rounded-ctl px-2.5 text-left hover:bg-surface-subtle touch:h-11"
        :data-cy="`day-show-${r.key}`"
        @click="emit('toggleShow', r.key)"
      >
        <span class="flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] border-[1.5px]" :class="show[r.key] ? 'border-brand bg-brand text-brand-on' : 'border-ink-faint'" aria-hidden="true">
          <svg v-if="show[r.key]" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </span>
        <span class="flex-1">{{ r.label }}</span>
      </button>
    </div>
  </div>
</template>
