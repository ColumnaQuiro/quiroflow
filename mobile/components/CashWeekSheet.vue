<script setup lang="ts">
import { listDayCloseState, listDayKey, listPaymentTotals, listWeekCsv } from '../../utils/calendarList'
import { formatMoney } from '../../utils/money'
import { sheetCsv } from '../../utils/sheetCsv'

// "Cierres de la semana" on a phone: per day what came in, whether it was
// closed and what the count was off by, the week by method, and the week as a
// spreadsheet. The web's ListWeekPanel: the same read (useWeekCloses) and the
// same rules (utils/calendarList), so both say the same of a day. A tap on a
// day opens its close, where a day nobody closed is closed late.
const props = defineProps<{ day: string }>()
const emit = defineEmits<{ openDay: [day: string]; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()
const { labelFor, ensureLoaded } = usePaymentMethods()
const exportsBlocked = useExportsBlocked()

const now = new Date()
const todayKey = listDayKey(now)
const mondayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
const monday = ref(mondayOf(new Date(`${props.day}T12:00:00`)))
const dayAt = (i: number) => new Date(monday.value.getFullYear(), monday.value.getMonth(), monday.value.getDate() + i)
const days = computed(() => Array.from({ length: 7 }, (_, i) => dayAt(i)))
const range = computed(() => ({ start: dayAt(0), end: dayAt(7) }))
const week = useWeekCloses(range)
const isThisWeek = computed(() => listDayKey(monday.value) === listDayKey(mondayOf(now)))
const moveWeek = (by: number) => (monday.value = new Date(monday.value.getFullYear(), monday.value.getMonth(), monday.value.getDate() + by * 7))
onMounted(ensureLoaded)

const totals = computed(() => listPaymentTotals(week.payments.value))

// A past day with no shift and no money was only left unclosed if it had
// visits: counted for those days alone, as Caja itself does.
const hadVisits = ref(new Set<string>())
const quietDays = computed(() => {
  if (week.loading.value) return []
  const opened = new Set(week.shifts.value.map((s) => listDayKey(s.opened_at)))
  return days.value.filter((d) => listDayKey(d) < todayKey && !opened.has(listDayKey(d)) && !totals.value.byDay[listDayKey(d)])
})
watch(quietDays, async (quiet) => {
  const accountId = store.accountId
  if (!accountId || !quiet.length) return
  const counts = await Promise.all(
    quiet.map((d) =>
      supabase
        .from('appointments')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .neq('status', 'cancelled')
        .is('deleted_at', null)
        .gte('starts_at', d.toISOString())
        .lt('starts_at', new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).toISOString()),
    ),
  )
  hadVisits.value = new Set([...hadVisits.value, ...quiet.filter((_, i) => (counts[i]!.count ?? 0) > 0).map((d) => listDayKey(d))])
})

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const time = (iso: string) => new Date(iso).toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' })
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const signed = (cents: number) => `${cents < 0 ? '−' : cents > 0 ? '+' : ''}${formatMoney(Math.abs(cents))}`
const rows = computed(() =>
  days.value.map((d) => {
    const key = listDayKey(d)
    const cents = totals.value.byDay[key] ?? 0
    const state = listDayCloseState(d, week.shifts.value, now, cents > 0 || hadVisits.value.has(key))
    const status =
      state.kind === 'closed'
        ? state.late
          ? t('Closed late', 'Cerrado tarde')
          : `${t('Closed', 'Cerrado')} ${time(state.at)}`
        : state.kind === 'unclosed'
          ? t('Not closed', 'Sin cerrar')
          : state.kind === 'open'
            ? t('Open', 'Abierto')
            : ''
    const diff = state.kind === 'closed' ? state.diffCents : null
    return {
      key,
      label: capital(d.toLocaleDateString(locale.value, { weekday: 'long', day: 'numeric' })),
      cents: key > todayKey ? null : cents,
      status: diff ? `${status} · ${t('difference', 'descuadre')} ${signed(diff)}` : status,
      diff,
      opens: key < todayKey && state.kind !== 'idle' ? key : null,
    }
  }),
)
const weekDiff = computed(() => {
  const diffs = rows.value.map((r) => r.diff).filter((d): d is number => d !== null)
  return diffs.length ? diffs.reduce((a, b) => a + b, 0) : null
})
const weekLabel = computed(() => {
  const part = (d: Date) => d.toLocaleDateString(locale.value, { day: 'numeric', month: 'short' }).replace('.', '')
  return `${part(dayAt(0))} – ${part(dayAt(6))}`
})

const sharing = ref(false)
async function exportWeek() {
  if (sharing.value) return
  sharing.value = true
  const file = sheetCsv(listWeekCsv(week.payments.value, week.shifts.value, t, labelFor))
  const result = await shareReportFile(file, `${t('cash-week', 'caja-semana')}-${listDayKey(monday.value)}.csv`, 'text/csv', t('Closes of the week', 'Cierres de la semana'))
  sharing.value = false
  const said = shareReportMessage(result, t)
  if (said) showToast(said, result.ok ? 'success' : 'error')
}
</script>

<template>
  <AppSheet :label="t('Closes of the week', 'Cierres de la semana')" cy="cash-week-sheet" @close="emit('close')">
    <div class="flex items-center gap-1">
      <div class="min-w-0 flex-1">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Closes of the week', 'Cierres de la semana') }}</p>
        <p class="text-[13px] tabular-nums text-ink-muted">{{ weekLabel }}</p>
      </div>
      <button type="button" class="flex h-11 w-11 items-center justify-center text-ink-700" :aria-label="t('Previous week', 'Semana anterior')" data-cy="cash-week-prev" @click="moveWeek(-1)"><AppChevron dir="left" :size="18" /></button>
      <button type="button" class="flex h-11 w-11 items-center justify-center text-ink-700 disabled:opacity-30" :disabled="isThisWeek" :aria-label="t('Next week', 'Semana siguiente')" data-cy="cash-week-next" @click="moveWeek(1)"><AppChevron :size="18" /></button>
    </div>

    <UiSkeleton v-if="week.loading.value" class="h-64 rounded-card" />
    <template v-else>
      <ul data-cy="cash-week-days">
        <li v-for="r in rows" :key="r.key" class="border-t border-line-divider">
          <component :is="r.opens ? 'button' : 'div'" :type="r.opens ? 'button' : undefined" class="flex min-h-12 w-full items-center gap-3 py-1.5 text-left" :data-cy="`cash-week-day-${r.key}`" @click="r.opens && emit('openDay', r.opens)">
            <span class="min-w-0 flex-1">
              <span class="block text-[14px]" :class="r.cents === null ? 'text-ink-muted' : 'text-ink-900'">{{ r.label }}</span>
              <span v-if="r.status" class="block text-[12.5px] tabular-nums" :class="r.diff ? 'text-danger-text' : 'text-ink-muted'">{{ r.status }}</span>
            </span>
            <span class="shrink-0 text-[14px] tabular-nums" :class="r.cents === null ? 'text-ink-muted' : 'text-ink-900'">{{ r.cents === null ? '—' : formatMoney(r.cents) }}</span>
            <AppChevron v-if="r.opens" class="text-ink-muted" :size="12" />
            <span v-else class="w-3" aria-hidden="true" />
          </component>
        </li>
        <li class="flex min-h-12 items-center gap-3 border-t border-line-divider py-1.5">
          <span class="min-w-0 flex-1">
            <span class="block text-[14px] font-semibold text-ink-900">{{ t('Week', 'Semana') }}</span>
            <span v-if="weekDiff !== null" class="block text-[12.5px] tabular-nums" :class="weekDiff ? 'text-danger-text' : 'text-ink-muted'">{{ weekDiff ? `${t('Difference', 'Descuadre')} ${signed(weekDiff)}` : t('It adds up', 'Cuadra') }}</span>
          </span>
          <span class="shrink-0 text-[14px] font-semibold tabular-nums text-ink-900" data-cy="cash-week-total">{{ formatMoney(totals.totalCents) }}</span>
          <span class="w-3" aria-hidden="true" />
        </li>
      </ul>

      <div class="border-t border-line-divider pt-3" data-cy="cash-week-by-method">
        <p class="text-[13px] text-ink-muted">{{ t('By method', 'Por método') }}</p>
        <div v-for="m in totals.byMethod" :key="m.method" class="flex min-h-9 items-center gap-3 text-[14px] text-ink-900">
          <span class="flex-1">{{ labelFor(m.method) }}</span><span class="tabular-nums">{{ formatMoney(m.cents) }}</span>
        </div>
        <p v-if="!totals.byMethod.length" class="py-1.5 text-[13.5px] text-ink-muted">{{ t('Nothing was taken this week.', 'Esta semana no se cobró nada.') }}</p>
        <div v-if="week.bonoSessionTimes.value.length" class="flex min-h-9 items-center gap-3 text-[14px] text-ink-muted">
          <span class="flex-1">{{ t('Bono sessions used (no money)', 'Sesiones de bono usadas (sin dinero)') }}</span><span class="tabular-nums">{{ week.bonoSessionTimes.value.length }}</span>
        </div>
      </div>
    </template>

    <p v-if="exportsBlocked" class="text-[12.5px] leading-snug text-ink-muted">{{ t('Data cannot be exported during the free trial. Exports turn on when you subscribe.', 'Durante la prueba gratuita no se pueden exportar datos. Se activan al suscribirte.') }}</p>
    <AppButton :disabled="week.loading.value || exportsBlocked || sharing" data-cy="cash-week-export" @click="exportWeek">{{ t('Export week', 'Exportar semana') }}</AppButton>
    <AppButton variant="quiet" @click="emit('close')">{{ t('Close', 'Cerrar') }}</AppButton>
  </AppSheet>
</template>
