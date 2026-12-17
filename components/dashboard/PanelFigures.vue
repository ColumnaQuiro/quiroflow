<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { PANEL_ACTIVE_DAYS, type PanelFigures } from '../../composables/usePanelFigures'

// The Panel's row of five figures: a big number and one grey line under it,
// separated by hairlines, never cards. Deltas are grey too -- the number
// already says whether it is good.
const props = defineProps<{
  figures: PanelFigures | null
  loading: boolean
  /** "esta semana", "este mes"... -- what the period is called in a sentence. */
  periodPhrase: string
  /** What the period before it is called: "la semana pasada". */
  previousPhrase: string
}>()

const t = useT()

const delta = computed(() => {
  const pct = props.figures?.collectedDeltaPct
  if (pct === null || pct === undefined) return ''
  const signed = `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)} %`
  return t(`${signed} vs ${props.previousPhrase}`, `${signed} que ${props.previousPhrase}`)
})
const activePct = computed(() => {
  const f = props.figures
  // With a practitioner picked, "seen by them" can outnumber "their own
  // patients" (they treat other people's too), and 200 % says nothing.
  if (!f || f.totalPatients === 0 || f.activePatients > f.totalPatients) return null
  return Math.round((f.activePatients / f.totalPatients) * 100)
})
</script>

<template>
  <div class="grid grid-cols-2 gap-x-4 gap-y-6 border-b border-line pb-6 md:grid-cols-3 xl:flex xl:gap-0" data-cy="panel-figures" :aria-busy="loading ? 'true' : undefined">
    <template v-if="loading || !figures">
      <div v-for="i in 5" :key="i" class="flex min-w-0 flex-col gap-2 xl:flex-1 xl:border-l xl:border-line xl:px-6 xl:first:border-l-0 xl:first:pl-0">
        <UiSkeleton class="h-7 w-20 rounded-ctlSm" />
        <UiSkeleton class="h-3 w-32 rounded-ctlSm" />
      </div>
    </template>
    <template v-else>
      <div class="flex min-w-0 flex-col gap-[3px] xl:flex-1 xl:border-l xl:border-line xl:px-6 xl:first:border-l-0 xl:first:pl-0" data-cy="panel-figure-visits">
        <p class="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink-900 tabular-nums">{{ figures.visits }}</p>
        <p class="text-[12.5px] text-ink-muted2">
          {{ t(`visits ${periodPhrase}`, `visitas ${periodPhrase}`) }}<template v-if="figures.upcoming > 0"> · <span class="tabular-nums">{{ figures.upcoming }}</span> {{ t('still to come', 'por venir') }}</template>
        </p>
      </div>
      <div class="flex min-w-0 flex-col gap-[3px] xl:flex-1 xl:border-l xl:border-line xl:px-6 xl:first:border-l-0 xl:first:pl-0" data-cy="panel-figure-collected">
        <p class="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink-900 tabular-nums">{{ formatMoney(figures.collectedCents) }}</p>
        <p class="text-[12.5px] text-ink-muted2">{{ t('collected', 'cobrado') }}<template v-if="delta"> · {{ delta }}</template></p>
      </div>
      <div class="flex min-w-0 flex-col gap-[3px] xl:flex-1 xl:border-l xl:border-line xl:px-6 xl:first:border-l-0 xl:first:pl-0" data-cy="panel-figure-pending">
        <p data-test="income-outstanding" class="text-[26px] font-semibold leading-tight tracking-[-0.02em] tabular-nums" :class="figures.pendingCents > 0 ? 'text-ink-900' : 'text-ink-faint'">{{ formatMoney(figures.pendingCents) }}</p>
        <p class="text-[12.5px] text-ink-muted2">
          <template v-if="figures.pendingInvoices === 0">{{ t('pending', 'pendiente') }}</template>
          <template v-else-if="figures.pendingInvoices === 1">{{ t('pending on 1 receipt', 'pendiente en 1 recibo') }}</template>
          <template v-else>{{ t('pending on', 'pendiente en') }} <span class="tabular-nums">{{ figures.pendingInvoices }}</span> {{ t('receipts', 'recibos') }}</template>
        </p>
      </div>
      <div class="flex min-w-0 flex-col gap-[3px] xl:flex-1 xl:border-l xl:border-line xl:px-6 xl:first:border-l-0 xl:first:pl-0" data-cy="panel-figure-active">
        <p class="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink-900 tabular-nums">{{ figures.activePatients }}</p>
        <p class="text-[12.5px] text-ink-muted2" :title="t(`Seen in the last ${PANEL_ACTIVE_DAYS} days, out of ${figures.totalPatients} patients`, `Atendidos en los últimos ${PANEL_ACTIVE_DAYS} días, de ${figures.totalPatients} pacientes en total`)">
          {{ t('active patients', 'pacientes activos') }}<template v-if="activePct !== null"> · <span class="tabular-nums">{{ activePct }} %</span></template>
        </p>
      </div>
      <div class="flex min-w-0 flex-col gap-[3px] xl:flex-1 xl:border-l xl:border-line xl:px-6 xl:first:border-l-0 xl:first:pl-0" data-cy="panel-figure-no-shows">
        <p class="text-[26px] font-semibold leading-tight tracking-[-0.02em] tabular-nums" :class="figures.noShowPct === null ? 'text-ink-faint' : 'text-ink-900'">{{ figures.noShowPct === null ? '—' : figures.noShows }}</p>
        <p class="text-[12.5px] text-ink-muted2">
          <template v-if="figures.noShowPct === null">{{ t('no-shows · no visits finished yet', 'ausencias · aún sin visitas terminadas') }}</template>
          <template v-else>{{ figures.noShows === 1 ? t('no-show', 'ausencia') : t('no-shows', 'ausencias') }} · <span class="tabular-nums">{{ figures.noShowPct }} %</span> {{ t('of finished visits', 'de las visitas terminadas') }}</template>
        </p>
      </div>
    </template>
  </div>
</template>
