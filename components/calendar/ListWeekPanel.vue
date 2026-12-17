<script setup lang="ts">
import { formatTime } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import { listDayKey, type ListDayClose, type ListVisit } from '~/utils/calendarList'

// "Cierres de la semana" beside the week list (design C2): per day, what
// came in, what the count was off by and whether it was closed; the week's
// takings by method with the bono sessions drawn (no money); and a warning
// for the latest past day nobody closed, with its visits still to process.
// Drawing only: the reads are useWeekCloses, the rules utils/calendarList,
// and both are the week list's too, so the day headers and this table agree.
//
// A past day nobody closed is closed afterwards from that day's own list:
// "Abrir cierre del miércoles" goes to it, where the cash panel beside the
// list is that day's close (useCashClose with a day): process what is left,
// count, note, close -- and the day reads "Cerrado tarde".

const props = withDefaults(
  defineProps<{
    days: Date[]
    now?: Date
    closes: Record<string, ListDayClose>
    cashByDay: Record<string, number>
    byMethod: { method: string; cents: number }[]
    totalCents: number
    /** Bono sessions drawn in the week: visits paid for with no money. */
    bonoSessions: number
    /** Per day key, that day's visits still to process (ListVisit.unprocessed). */
    unprocessedByDay: Record<string, ListVisit[]>
    loading?: boolean
    privacy?: boolean
    /** Beside the calendar grid (CashSide): an X that closes the panel. */
    closable?: boolean
  }>(),
  { now: () => new Date(), loading: false, privacy: false, closable: false },
)
const emit = defineEmits<{
  /** "Procesar las N": the first of that day's unprocessed visits; the card updates as each is done. */
  process: [visitId: string]
  /** "Abrir cierre del miércoles": that day's list, with its close beside it. */
  openDay: [dayKey: string]
  /** "Abrir cierre de hoy". */
  openCash: []
  /** "Exportar semana". */
  export: []
  /** The X, when closable. */
  close: []
}>()
const t = useT()
const exportsBlocked = useExportsBlocked()
const { labelFor } = usePaymentMethods()

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
function shortDay(d: Date) {
  const s = d.toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric' }).replace('.', '')
  return s.charAt(0).toUpperCase() + s.slice(1)
}
/** When a day was closed late: "jue 09:10". */
function lateWhen(iso: string) {
  return `${new Date(iso).toLocaleDateString(locale.value, { weekday: 'short' }).replace('.', '')} ${formatTime(iso)}`
}
function signedEur(cents: number) {
  return `${cents < 0 ? '−' : cents > 0 ? '+' : ''}${formatMoney(Math.abs(cents))}`
}

const todayKey = computed(() => listDayKey(props.now))
const rows = computed(() =>
  props.days.map((d) => {
    const key = listDayKey(d)
    const c = props.closes[key]
    const future = key > todayKey.value
    const pending = props.unprocessedByDay[key]?.length ?? 0
    let status: { text: string; cls: string } | null = null
    if (c?.kind === 'closed') status = { text: c.late ? `${t('Closed late', 'Cerrado tarde')} · ${lateWhen(c.at)}` : `${t('Closed', 'Cerrado')} ${formatTime(c.at)}`, cls: c.diffCents ? 'bg-danger-bg text-danger-text' : 'bg-success-bg text-success-text' }
    else if (c?.kind === 'unclosed') status = { text: pending ? t(`${pending} visits left`, `Faltan ${pending} visitas`) : t('Not closed', 'Sin cerrar'), cls: 'bg-warning-bg text-warning-text' }
    else if (c?.kind === 'open') status = { text: t('Open', 'Abierto'), cls: 'bg-warning-bg text-warning-text' }
    return {
      key,
      label: key === todayKey.value ? `${shortDay(d)} · ${t('today', 'hoy')}` : shortDay(d),
      today: key === todayKey.value,
      future,
      cash: future ? null : (props.cashByDay[key] ?? 0),
      diff: c?.kind === 'closed' ? c.diffCents : null,
      status,
      tomorrow: c?.kind === 'tomorrow',
      note: c?.kind === 'closed' ? c.note : null,
    }
  }),
)
const weekDiff = computed(() => {
  const diffs = rows.value.map((r) => r.diff).filter((d): d is number => d !== null)
  return diffs.length ? diffs.reduce((a, b) => a + b, 0) : null
})

// The latest past day nobody closed, and how many more there are.
const unclosed = computed(() => {
  const past = props.days.filter((d) => props.closes[listDayKey(d)]?.kind === 'unclosed')
  const last = past[past.length - 1]
  if (!last) return null
  const key = listDayKey(last)
  const visits = props.unprocessedByDay[key] ?? []
  return { key, weekday: last.toLocaleDateString(locale.value, { weekday: 'long' }), visits, more: past.length - 1 }
})
const unclosedNames = computed(() => {
  const v = unclosed.value?.visits ?? []
  const names = v.slice(0, 3).map((x) => x.patientName)
  const rest = v.length - names.length
  return rest > 0 ? `${names.join(', ')} ${t(`and ${rest} more`, `y ${rest} más`)}` : names.join(v.length === 2 ? ` ${t('and', 'y')} ` : ', ')
})
</script>

<template>
  <aside :aria-label="t('Closes of the week', 'Cierres de la semana')" class="flex w-full shrink-0 flex-col overflow-y-auto border-l border-line bg-surface shadow-drawer lg:w-[448px]" data-cy="list-week-panel">
    <div class="border-b border-line-divider px-[22px] pb-3 pt-4">
      <div class="flex items-center gap-2">
        <h2 class="grow text-base font-semibold text-ink-900">{{ t('Closes of the week', 'Cierres de la semana') }}</h2>
        <button v-if="closable" type="button" :aria-label="t('Close', 'Cerrar')" class="-mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-ctlSm text-ink-muted2 hover:bg-surface-subtle touch:h-11 touch:w-11" data-cy="list-week-panel-close" @click="emit('close')">
          <svg width="13" height="13" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" /></svg>
        </button>
      </div>
      <p class="mt-0.5 text-[12px] text-ink-muted">{{ t('One close per day', 'Un cierre por día') }}</p>
    </div>

    <div v-if="loading" class="space-y-2.5 px-[22px] pt-4">
      <UiSkeleton v-for="i in 6" :key="i" class="h-3.5 w-full rounded-ctlSm" />
    </div>

    <template v-else>
      <div class="px-[22px] pt-1.5">
        <table class="w-full border-collapse text-[12.5px]" data-cy="list-week-closes">
          <thead>
            <tr class="text-[10.5px] font-medium uppercase tracking-[.07em] text-ink-muted">
              <th class="border-b border-line-divider py-[7px] text-left font-normal">{{ t('Day', 'Día') }}</th>
              <th class="border-b border-line-divider py-[7px] text-right font-normal">{{ t('Collected', 'Cobrado') }}</th>
              <th class="border-b border-line-divider py-[7px] text-right font-normal">{{ t('Difference', 'Descuadre') }}</th>
              <th class="border-b border-line-divider py-[7px] text-right font-normal">{{ t('Status', 'Estado') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rows" :key="r.key" :class="{ 'bg-brand-tint': r.today }" :data-cy="`list-week-close-${r.key}`">
              <td class="border-b border-line-divider py-[7px] pl-1" :class="r.today ? 'font-semibold text-brand-text' : r.future ? 'text-ink-muted' : 'font-semibold text-ink-900'">{{ r.label }}</td>
              <td class="border-b border-line-divider py-[7px] text-right tabular-nums" :class="r.cash === null ? 'text-ink-muted' : 'text-ink-900'">{{ r.cash === null ? '—' : formatMoney(r.cash) }}</td>
              <td class="border-b border-line-divider py-[7px] text-right tabular-nums" :class="r.diff === null ? 'text-ink-muted' : r.diff === 0 ? 'text-success-text' : 'text-danger-text'">{{ r.diff === null ? '—' : signedEur(r.diff) }}</td>
              <td class="border-b border-line-divider py-[7px] pr-1 text-right">
                <span v-if="r.status" class="inline-flex h-[18px] items-center whitespace-nowrap rounded-pill px-[7px] text-[10.5px] font-normal" :class="r.status.cls" :title="r.note ?? undefined">{{ r.status.text }}</span>
                <span v-else-if="r.tomorrow" class="text-[12px] text-ink-muted">{{ t('tomorrow', 'mañana') }}</span>
                <span v-else class="text-ink-muted">—</span>
              </td>
            </tr>
            <tr>
              <td class="py-[7px] pl-1 font-normal text-ink-900">{{ t('Week', 'Semana') }}</td>
              <td class="py-[7px] text-right tabular-nums font-normal text-ink-900" data-cy="list-week-total">{{ formatMoney(totalCents) }}</td>
              <td class="py-[7px] text-right tabular-nums font-normal" :class="weekDiff === null ? 'text-ink-muted' : weekDiff === 0 ? 'text-success-text' : 'text-danger-text'">{{ weekDiff === null ? '—' : signedEur(weekDiff) }}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mx-[22px] mt-4 flex flex-col gap-[7px] rounded-card border border-line p-3 text-[13px]" data-cy="list-week-by-method">
        <span class="text-[10.5px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('By method · week', 'Por método · semana') }}</span>
        <div v-for="m in byMethod" :key="m.method" class="flex items-center">
          <span class="grow text-ink-900">{{ labelFor(m.method) }}</span><span class="tabular-nums text-ink-900">{{ formatMoney(m.cents) }}</span>
        </div>
        <p v-if="byMethod.length === 0" class="text-ink-muted">{{ t('Nothing collected this week yet.', 'Esta semana aún no se ha cobrado nada.') }}</p>
        <div class="h-px bg-line-divider" />
        <div class="flex items-center text-ink-muted">
          <span class="grow">{{ t('Bono sessions used (no money)', 'Sesiones de bono usadas (sin dinero)') }}</span><span class="tabular-nums">{{ bonoSessions }}</span>
        </div>
      </div>

      <div v-if="unclosed" class="mx-[22px] mt-3.5 flex flex-col gap-1.5 rounded-card border border-warning-border bg-warning-bg p-3" data-cy="list-week-unclosed">
        <p class="text-[13px] font-semibold text-warning-text">
          {{ t(`${unclosed.weekday} was not closed`, `El ${unclosed.weekday} quedó sin cerrar`) }}<template v-if="unclosed.more > 0"> {{ t(`(and ${unclosed.more} more days)`, `(y ${unclosed.more} días más)`) }}</template>
        </p>
        <p v-if="unclosed.visits.length" class="text-[12px] text-warning-text">
          <span :class="{ 'select-none blur-sm': privacy }">{{ unclosedNames }}</span>
          {{ unclosed.visits.length === 1 ? t('is still unprocessed.', 'sigue sin procesar.') : t('are still unprocessed.', 'siguen sin procesar.') }}
        </p>
        <p v-else class="text-[12px] text-warning-text">{{ t('Its visits are all processed: it can be closed with its count now.', 'Sus visitas están procesadas: ya se puede cerrar con su recuento.') }}</p>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-if="unclosed.visits.length"
            type="button"
            class="inline-flex h-[26px] items-center rounded-ctlSm border border-warning-accent bg-warning-accent px-2.5 text-[12px] font-normal text-warning-on hover:opacity-90 touch:h-10"
            data-cy="list-week-process-day"
            @click="emit('process', unclosed.visits[0]!.id)"
          >
            {{ unclosed.visits.length === 1 ? t('Process it', 'Procesarla') : t(`Process the ${unclosed.visits.length}`, `Procesar las ${unclosed.visits.length}`) }}
          </button>
          <button
            type="button"
            class="inline-flex h-[26px] items-center rounded-ctlSm border border-line-control bg-surface px-2.5 text-[12px] font-normal text-ink-700 hover:border-line-controlHover touch:h-10"
            data-cy="list-week-open-day"
            @click="emit('openDay', unclosed.key)"
          >
            {{ t(`Open ${unclosed.weekday}'s close`, `Abrir cierre del ${unclosed.weekday}`) }}
          </button>
        </div>
      </div>
    </template>

    <div class="flex-1" />
    <div class="sticky bottom-0 flex gap-2 border-t border-line-divider bg-surface px-[22px] py-3.5">
      <UiBtn data-cy="list-week-export" :disabled="loading || exportsBlocked" @click="emit('export')">{{ t('Export week', 'Exportar semana') }}</UiBtn>
      <ExportTrialTip />
      <UiBtn variant="primary" class="flex-1" data-cy="list-week-open-cash" @click="emit('openCash')">{{ t("Open today's close", 'Abrir cierre de hoy') }}</UiBtn>
    </div>
  </aside>
</template>
