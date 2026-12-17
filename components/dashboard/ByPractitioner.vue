<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import type { PanelPractitionerRow } from '../../composables/usePanelFigures'

// "Por profesional": each practitioner's visits and takings for the Panel's
// period. Money nobody can be credited with (an unallocated imported payment)
// is its own row rather than dropped, so the column adds up to the figure
// above it.
const props = defineProps<{
  rows: PanelPractitionerRow[]
  names: Map<string, string>
  loading: boolean
  periodPhrase: string
}>()

const t = useT()
const named = computed(() =>
  props.rows
    .filter((r) => r.visits > 0 || r.collectedCents > 0)
    .map((r) => ({ ...r, name: r.id ? (props.names.get(r.id) ?? t('Former team member', 'Antiguo miembro del equipo')) : t('Unassigned', 'Sin asignar') })),
)
</script>

<template>
  <section class="flex flex-col" data-cy="panel-by-practitioner" :aria-busy="loading ? 'true' : undefined">
    <div class="mb-2 flex items-baseline gap-2.5">
      <h2 class="text-[14px] font-semibold text-ink-900">{{ t('By practitioner', 'Por profesional') }}</h2>
      <p class="text-[12.5px] text-ink-muted2">{{ periodPhrase }}</p>
    </div>
    <div class="flex items-center gap-3.5 border-b border-line-row pb-2.5 text-[11px] uppercase tracking-[.08em] text-ink-faint">
      <span class="flex-1">{{ t('Practitioner', 'Profesional') }}</span>
      <span class="w-[54px] text-right">{{ t('Visits', 'Visitas') }}</span>
      <span class="w-[88px] text-right">{{ t('Collected', 'Cobrado') }}</span>
    </div>
    <template v-if="loading">
      <div v-for="i in 3" :key="i" class="flex items-center gap-3.5 border-b border-line-row py-3">
        <UiSkeleton class="h-3 w-28 rounded-ctlSm" />
        <UiSkeleton class="ml-auto h-3 w-16 rounded-ctlSm" />
      </div>
    </template>
    <p v-else-if="named.length === 0" class="py-3 text-[13px] text-ink-faint">{{ t('No visits or takings in this period.', 'Sin visitas ni cobros en este periodo.') }}</p>
    <div v-else>
      <div v-for="r in named" :key="r.id ?? 'none'" class="flex items-center gap-3.5 border-b border-line-row py-[11px] text-[13.5px]">
        <span class="min-w-0 flex-1 truncate text-ink-900">{{ r.name }}</span>
        <span class="w-[54px] text-right tabular-nums text-ink-900">{{ r.visits }}</span>
        <span class="w-[88px] text-right tabular-nums" :class="r.collectedCents > 0 ? 'text-ink-900' : 'text-ink-faint'">{{ formatMoney(r.collectedCents) }}</span>
      </div>
    </div>
  </section>
</template>
