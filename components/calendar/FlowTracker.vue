<script setup lang="ts">
import type { AppointmentStage } from '~/utils/appointmentStage'
import { FILTER_DOT_CLASS } from '~/composables/useAppointmentStage'

// Who is in the building right now, and the one step each of them needs
// next: charging. The column is a stage from utils/appointmentStage -- not
// the raw flow timestamps -- so a person here is always where their block on
// the grid and their track in the appointment panel say. Two columns where
// the clinic marks «En consulta» (Han llegado → En consulta), one otherwise.

export interface FlowRow {
  id: string
  name: string
  stage: AppointmentStage
  /** "llegó 17:36 · cita 18:00 · debe 40,00 €". */
  sub: string
  /** Charged already, still open (utils/visitCharging chargeLeavesVisitOpen):
   *  in session, the step left is to finish it, not to charge. */
  paid?: boolean
}

// loading: today's visits have not arrived yet -- the columns keep their
// titles and show a placeholder rather than a "0" that is not true yet.
const props = defineProps<{ rows: FlowRow[]; privacy?: boolean; loading?: boolean; /** The clinic marks «En consulta» (accounts.calendar_flow_steps). */ marksSession?: boolean }>()
const emit = defineEmits<{ advance: [id: string]; open: [id: string] }>()
const t = useT()

const columns = computed(() => {
  const of = (stage: AppointmentStage) => props.rows.filter((r) => r.stage === stage)
  const arrived = { key: 'arrived' as const, dot: FILTER_DOT_CLASS.arrived, title: t('Arrived', 'Han llegado'), rows: of('arrived'), action: props.marksSession ? t('Into session', 'Pasa a consulta') : t('Charge', 'Cobrar'), arrow: !!props.marksSession }
  const inSession = of('withp')
  // «En consulta» gets its column where the clinic marks it, or while
  // someone is still in it after the clinic switched the step off.
  if (!props.marksSession && !inSession.length) return [arrived]
  return [arrived, { key: 'withp' as const, dot: 'bg-info-accent', title: t('In session', 'En consulta'), rows: inSession, action: t('Charge', 'Cobrar'), arrow: false }]
})
// «En consulta» charges -- unless they paid on arrival, when it finishes.
const actionOf = (col: { key: string; action: string }, r: FlowRow) => (col.key === 'withp' && r.paid ? t('Finish', 'Terminar') : col.action)
</script>

<template>
  <div class="space-y-3">
    <section v-for="col in columns" :key="col.key" :data-cy="`flow-${col.key}`" class="rounded-card border border-line bg-surface p-2.5">
      <div class="flex items-center gap-1.5 px-0.5">
        <span class="h-2 w-2 shrink-0 rounded-full" :class="col.dot" aria-hidden="true" />
        <h2 class="grow text-[12.5px] font-semibold text-ink-700">{{ col.title }}</h2>
        <UiSkeleton v-if="loading" class="h-[18px] w-5 rounded-pill" />
        <UiPill v-else data-cy="flow-count" class="tabular-nums">{{ col.rows.length }}</UiPill>
      </div>
      <UiSkeleton v-if="loading" class="mt-2 h-3.5 w-2/3 rounded-ctlSm" />
      <ul v-else class="mt-2 space-y-1.5">
        <li v-for="r in col.rows" :key="r.id" data-cy="flow-row" :data-appointment-id="r.id" class="flex items-stretch overflow-hidden rounded-ctlSm border border-line-row">
          <button type="button" data-cy="flow-open" class="min-w-0 grow px-2 py-1.5 text-left hover:bg-surface-subtle" @click="emit('open', r.id)">
            <span class="block truncate text-[13px] font-normal text-ink-700" :class="{ 'select-none blur-sm': privacy }">{{ r.name }}</span>
            <span class="block text-[11.5px] leading-snug text-ink-muted">{{ r.sub }}</span>
          </button>
          <button
            type="button"
            data-cy="flow-advance"
            :aria-label="`${actionOf(col, r)}: ${privacy ? '' : r.name}`"
            :title="actionOf(col, r)"
            class="flex min-h-9 touch:min-h-11 min-w-9 touch:min-w-11 shrink-0 items-center justify-center border-l border-line-row px-2 text-[12.5px] font-normal hover:bg-surface-subtle"
            :class="col.arrow ? 'text-brand-text' : 'text-success-text'"
            @click="emit('advance', r.id)"
          >
            <svg v-if="col.arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" class="h-4 w-4"><path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14M13 6l6 6-6 6" /></svg>
            <template v-else>{{ actionOf(col, r) }}</template>
          </button>
        </li>
      </ul>
      <p v-if="!loading && col.rows.length === 0" class="mt-1.5 px-0.5 text-[12px] text-ink-faint">—</p>
    </section>
  </div>
</template>
