<script setup lang="ts">
import { formatEur, formatTime } from '~/utils/billing'
import {
  LIST_WEEK_NEEDS,
  listActionLabel,
  listActionTone,
  listDayKey,
  listSortVisits,
  listWeekAction,
  listWeekAmount,
  listWeekCounts,
  listWeekMatches,
  listWeekNeeds,
  type ListAction,
  type ListDayClose,
  type ListTone,
  type ListVisit,
  type ListWeekFilter,
  type ListWeekNeed,
} from '~/utils/calendarList'

// The calendar's "Lista" for a week (design C2): what is still pending, day
// by day -- to process, to charge, owed, nothing booked next, unconfirmed --
// under a header per day that says how that day's cash was closed. The page
// hands the visits over already worked out (ListVisit) and routes every
// button; the closes come from the week panel's reads (useWeekCloses).

const props = withDefaults(
  defineProps<{
    visits: ListVisit[]
    /** The days on screen, in order (the week, or the work week). */
    days: Date[]
    /** v-model:filter. "Solo lo pendiente" by default: the week list is a to-do list. */
    filter?: ListWeekFilter
    now?: Date
    /** Per day key: how its cash was closed (listDayCloseState). Omitted, the header shows no pill. */
    closes?: Record<string, ListDayClose>
    /** Per day key: what came in that day (receipts). Omitted, the header shows no total. */
    cashByDay?: Record<string, number>
    privacy?: boolean
    loading?: boolean
    readOnly?: boolean
  }>(),
  { filter: 'pending', now: () => new Date(), closes: () => ({}), cashByDay: () => ({}), privacy: false, loading: false, readOnly: false },
)
const emit = defineEmits<{
  'update:filter': [filter: ListWeekFilter]
  action: [action: ListAction, visitId: string]
  open: [visitId: string]
}>()
const t = useT()

const needs = computed(() => listWeekNeeds(props.visits, props.now))
const counts = computed(() => listWeekCounts(props.visits, needs.value))

const NEED_LABEL = computed<Record<ListWeekNeed, string>>(() => ({
  unprocessed: t('Unprocessed', 'Sin procesar'),
  checkout: t('To pay', 'Por cobrar'),
  owes: t('Owes', 'Debe'),
  next: t('No next visit', 'Sin próxima cita'),
  unconfirmed: t('Unconfirmed', 'Sin confirmar'),
}))
const NEED_FILTER_LABEL = computed<Record<ListWeekNeed, string>>(() => ({ ...NEED_LABEL.value, owes: t('Owe', 'Deben') }))
const NEED_PILL: Record<ListWeekNeed, string> = {
  unprocessed: 'bg-warning-bg text-warning-text',
  checkout: 'bg-warning-accent text-warning-on',
  owes: 'bg-danger-bg text-danger-text',
  next: 'bg-chip-bg text-chip-text',
  unconfirmed: 'bg-warning-bg text-warning-text',
}
const MONEY_CLASS: Record<ListTone, string> = {
  brand: 'text-brand-text',
  success: 'text-success-text',
  info: 'text-info-text',
  warning: 'text-warning-text',
  danger: 'text-danger-text',
  muted: 'text-ink-muted',
  ink: 'text-ink-900',
}
const BUTTON_CLASS: Record<string, string> = {
  primary: 'border-brand bg-brand font-semibold text-brand-on hover:bg-brand-hover',
  success: 'border-success-accent bg-success-accent font-semibold text-success-on hover:opacity-90',
  warning: 'border-warning-accent bg-warning-accent font-semibold text-warning-on hover:opacity-90',
  secondary: 'border-line-control bg-surface text-ink-700 hover:border-line-controlHover',
  ghost: 'border-transparent text-ink-muted hover:bg-surface-subtle',
}

const collapsed = ref(new Set<string>())
function toggleDay(key: string) {
  const next = new Set(collapsed.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsed.value = next
}

function dayLabel(d: Date) {
  const s = d.toLocaleDateString(t('en-GB', 'es-ES'), { weekday: 'short', day: 'numeric' }).replace('.', '')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function closePill(c: ListDayClose | undefined): { text: string; cls: string } | null {
  if (!c) return null
  switch (c.kind) {
    case 'closed':
      if (c.diffCents) {
        const sign = c.diffCents < 0 ? '−' : '+'
        return { text: `${c.late ? t('Closed late', 'Cerrado tarde') : t('Closed', 'Cerrado')} · ${sign}${formatEur(Math.abs(c.diffCents))}`, cls: 'bg-danger-bg text-danger-text' }
      }
      return { text: c.late ? t('Closed late', 'Cerrado tarde') : t('Closed', 'Cerrado'), cls: 'bg-success-bg text-success-text' }
    case 'open':
      return { text: t('Open', 'Abierto'), cls: 'bg-warning-bg text-warning-text' }
    case 'unclosed':
      return { text: t('Not closed', 'Sin cerrar'), cls: 'bg-warning-bg text-warning-text' }
    case 'tomorrow':
      return { text: t('Tomorrow', 'Mañana'), cls: 'bg-chip-bg text-chip-text' }
    default:
      return null
  }
}

const groups = computed(() => {
  const todayKey = listDayKey(props.now)
  const byDay = new Map<string, ListVisit[]>()
  for (const v of props.visits) {
    if (v.stage === 'cancelled') continue
    const k = listDayKey(v.startsAt)
    ;(byDay.get(k) ?? byDay.set(k, []).get(k)!).push(v)
  }
  return props.days.map((d) => {
    const key = listDayKey(d)
    const all = byDay.get(key) ?? []
    const rows = listSortVisits(all.filter((v) => listWeekMatches(props.filter, v, needs.value))).map((v) => {
      const n = needs.value.get(v.id) ?? []
      // Under a need's chip, the row speaks about that need; otherwise about its most pressing one.
      const need: ListWeekNeed | null = props.filter !== 'all' && props.filter !== 'pending' ? props.filter : (n[0] ?? null)
      const action = need && !props.readOnly ? listWeekAction(need) : null
      return {
        v,
        need,
        action,
        actionLabel: action ? listActionLabel(action, t, v.hasNext) : '',
        actionTone: action ? listActionTone(action) : null,
        meta: [v.typeName, v.roomName, v.bono?.drawn === false && v.bono.choices === 1 ? `bono ${v.bono.remaining}/${v.bono.total}` : null].filter(Boolean).join(' · '),
        amount: listWeekAmount(v, need, t),
      }
    })
    const cash = props.cashByDay[key]
    return {
      key,
      label: key === todayKey ? `${dayLabel(d)} · ${t('today', 'hoy')}` : dayLabel(d),
      today: key === todayKey,
      count: all.length,
      pill: closePill(props.closes[key]),
      cash: cash === undefined ? null : key > todayKey ? null : formatEur(cash),
      rows,
    }
  })
})

const SCOPE_CHIPS = computed<{ key: ListWeekFilter; n: number; label: string }[]>(() => [
  { key: 'all', n: counts.value.all, label: t('The whole week', 'Toda la semana') },
  { key: 'pending', n: counts.value.pending, label: t('Only what is pending', 'Solo lo pendiente') },
])
const CHIPS = computed<{ key: ListWeekFilter; n: number; label: string }[]>(() => LIST_WEEK_NEEDS.map((k) => ({ key: k, n: counts.value[k], label: NEED_FILTER_LABEL.value[k] })))
</script>

<template>
  <section :aria-label="t('Pending this week', 'Pendientes de la semana')" class="flex min-h-0 min-w-0 flex-1 flex-col bg-surface" data-cy="calendar-list-week">
    <div class="flex min-h-[52px] shrink-0 items-center gap-2 overflow-x-auto px-4 py-2 [scrollbar-width:none] md:px-5">
      <button
        v-for="c in SCOPE_CHIPS"
        :key="c.key"
        type="button"
        :data-cy="`list-week-filter-${c.key}`"
        :aria-pressed="filter === c.key"
        class="flex h-7 shrink-0 items-center gap-1.5 rounded-pill border px-3 text-[12.5px] font-medium transition-colors touch:h-11"
        :class="filter === c.key ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line-control bg-surface text-ink-700 hover:border-line-controlHover'"
        @click="emit('update:filter', c.key)"
      >
        {{ c.label }} <strong class="font-mono font-semibold">{{ c.n }}</strong>
      </button>
      <span class="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden="true" />
      <button
        v-for="c in CHIPS"
        :key="c.key"
        type="button"
        :data-cy="`list-week-filter-${c.key}`"
        :aria-pressed="filter === c.key"
        class="flex h-7 shrink-0 items-center gap-1.5 rounded-pill border px-3 text-[12.5px] font-medium transition-colors touch:h-11"
        :class="
          filter === c.key
            ? 'border-ink-900 bg-ink-900 text-surface'
            : c.key === 'unprocessed' && c.n > 0
              ? 'border-warning-border bg-warning-bg text-warning-text hover:border-warning-accent'
              : c.key === 'owes' && c.n > 0
                ? 'border-line-control bg-surface text-danger-text hover:border-line-controlHover'
                : 'border-line-control bg-surface text-ink-700 hover:border-line-controlHover'
        "
        @click="emit('update:filter', filter === c.key ? 'pending' : c.key)"
      >
        {{ c.label }} <strong class="font-mono font-semibold">{{ c.n }}</strong>
      </button>
    </div>

    <div class="min-h-0 flex-1 overflow-auto border-t border-line">
      <div role="table" :aria-label="t('Pending visits of the week', 'Visitas pendientes de la semana')" class="min-w-[680px]">
        <div role="row" class="sticky top-0 z-[2] grid h-[30px] grid-cols-[62px_minmax(0,1.6fr)_130px_minmax(0,0.8fr)_150px] items-center gap-3 border-b border-line bg-surface-subtle px-4 md:px-5">
          <span v-for="h in [t('Time', 'Hora'), t('Patient', 'Paciente'), t('What is missing', 'Qué falta'), t('Amount', 'Importe')]" :key="h" role="columnheader" class="text-[10.5px] font-[650] uppercase tracking-[.07em] text-ink-muted">{{ h }}</span>
          <span role="columnheader" class="text-right text-[10.5px] font-[650] uppercase tracking-[.07em] text-ink-muted">{{ t('Action', 'Acción') }}</span>
        </div>

        <template v-if="loading">
          <div v-for="i in 6" :key="i" class="flex h-[38px] items-center gap-3 border-b border-line-row px-4 md:px-5">
            <UiSkeleton class="h-3 w-24 rounded-ctlSm" />
            <UiSkeleton class="h-3 w-48 rounded-ctlSm" />
          </div>
        </template>

        <template v-else>
          <div v-for="g in groups" :key="g.key" role="rowgroup" :data-cy="`list-week-day-${g.key}`">
            <div
              role="row"
              class="sticky top-[30px] z-[1] flex h-9 cursor-pointer items-center gap-2.5 border-b border-line px-4 md:px-5"
              :class="g.today ? 'bg-brand-tint' : 'bg-surface-subtle'"
              :aria-expanded="!collapsed.has(g.key)"
              @click="toggleDay(g.key)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-muted transition-transform" :class="{ '-rotate-90': collapsed.has(g.key) }" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              <span role="rowheader" class="text-[13px] font-[650]" :class="g.today ? 'text-brand-text' : 'text-ink-900'">{{ g.label }}</span>
              <span class="text-[12px] text-ink-muted"><span class="font-mono">{{ g.count }}</span> {{ g.count === 1 ? t('visit', 'cita') : t('visits', 'citas') }}</span>
              <span v-if="g.pill" class="inline-flex h-[18px] items-center rounded-pill px-[7px] text-[10.5px] font-[620]" :class="g.pill.cls" data-cy="list-week-day-close">{{ g.pill.text }}</span>
              <span class="grow" />
              <span v-if="g.cash" class="font-mono text-[12.5px] font-semibold text-ink-900">{{ g.cash }}</span>
            </div>
            <template v-if="!collapsed.has(g.key)">
              <div
                v-for="r in g.rows"
                :key="r.v.id"
                role="row"
                data-cy="list-week-row"
                :data-appointment-id="r.v.id"
                class="grid min-h-[38px] cursor-pointer grid-cols-[62px_minmax(0,1.6fr)_130px_minmax(0,0.8fr)_150px] items-center gap-3 border-b border-line-row px-4 hover:bg-surface-subtle md:px-5"
                @click="emit('open', r.v.id)"
              >
                <span role="cell" class="font-mono text-[12.5px] font-semibold tabular-nums text-ink-900">{{ formatTime(r.v.startsAt) }}</span>
                <span role="cell" class="flex min-w-0 items-center gap-2">
                  <span class="truncate text-[13px] font-[630] text-ink-900" :class="{ 'select-none blur-sm': privacy }">{{ r.v.patientName }}</span>
                  <span v-if="r.meta" class="truncate text-[12px] text-ink-muted">{{ r.meta }}</span>
                </span>
                <span role="cell">
                  <span v-if="r.need" class="inline-flex h-[18px] items-center whitespace-nowrap rounded-pill px-[7px] text-[10.5px] font-[620]" :class="NEED_PILL[r.need]">{{ NEED_LABEL[r.need] }}</span>
                </span>
                <span role="cell" class="truncate font-mono text-[12px] tabular-nums" :class="MONEY_CLASS[r.amount.tone]">{{ r.amount.text }}</span>
                <span role="cell" class="flex justify-end">
                  <button
                    v-if="r.action"
                    type="button"
                    data-cy="list-week-action"
                    :data-action="r.action"
                    class="inline-flex h-[26px] items-center whitespace-nowrap rounded-ctlSm border px-2.5 text-[12px] font-medium touch:h-10"
                    :class="BUTTON_CLASS[r.actionTone!]"
                    @click.stop="emit('action', r.action!, r.v.id)"
                  >
                    {{ r.actionLabel }}
                  </button>
                </span>
              </div>
            </template>
          </div>
          <UiEmptyState v-if="counts.all === 0" class="py-10" :title="t('No visits this week', 'No hay citas esta semana')" />
          <UiEmptyState v-else-if="groups.every((g) => g.rows.length === 0)" class="py-10" :title="t('Nothing pending', 'Nada pendiente')" />
        </template>
      </div>
    </div>
  </section>
</template>
