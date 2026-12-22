<script setup lang="ts">
// Relative, not ~/: mobile/ imports this directory too.
import { firstOfMonth, markedDayStyle, monthDayKey, monthDayNumber, monthWeeks, type PatientMonth } from '../../utils/calendarMonths'
import type { MonthStripClose } from '../../utils/calendarList'

// The months at the left of the calendar, as PracticeHub has them (canvas
// 4RvjrkfM…, option B, 22 Dec 2026): one or two under each other, each
// folding on its own from its name, then the hovered patient's visits in
// words and the jumps in weeks from today. It says what the month row over
// the grid said (CalendarMonthStrip): the days on screen banded, today in the
// brand, a hovered patient's days in their visits' colours, and the cash
// close as a dot under each day of the week on screen.

const props = withDefaults(defineProps<{
  /** The first month shown. */
  month: Date
  count: 1 | 2
  /** The first and last day the grid shows. */
  rangeStart: Date
  rangeEnd: Date
  /** The hovered patient's visit days: date key to the colour of that day's
   *  first visit's type, null where it has none (brand purple). */
  marked: Map<string, string | null>
  markedState: 'ready' | 'loading' | 'failed'
  counts?: PatientMonth[]
  patientName: string | null
  /** The hovered visit's type colour, for the dot beside the name. */
  patientColor?: string | null
  privacy?: boolean
  /** How the cash closed on each day of the week on screen, by date key. */
  closes?: Map<string, MonthStripClose>
}>(), { privacy: false, patientColor: null, counts: () => [], closes: () => new Map() })
const emit = defineEmits<{ pick: [day: Date]; shift: [months: -1 | 1]; weeks: [n: number] }>()

const t = useT()

const CLOSE_WORDS: Record<MonthStripClose, () => string> = {
  closed: () => t('cash closed', 'caja cerrada'),
  difference: () => t('cash closed with a difference', 'caja cerrada con descuadre'),
  unclosed: () => t('cash not closed', 'caja sin cerrar'),
}
const CLOSE_DOT: Record<MonthStripClose, string> = {
  closed: 'bg-success-accent',
  difference: 'bg-danger-text',
  unclosed: 'bg-warning-accent',
}

// Folded months, by their place (the first, the second): "I only want this
// month open" holds as the months go by. Per device, like the column itself.
const FOLDED_KEY = 'quiroflow-calendar-months-folded'
const folded = ref<boolean[]>([false, false])
onMounted(() => {
  try {
    const stored = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]') as unknown[]
    folded.value = [stored[0] === true, stored[1] === true]
  } catch {
    // Storage blocked or unreadable: both open.
  }
})
function toggleFolded(i: number) {
  folded.value = folded.value.map((f, j) => (j === i ? !f : f))
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify(folded.value))
  } catch {
    // Storage blocked: remembered for this visit only.
  }
}

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
// "lu ma mi…": a Monday and the six days after it.
const weekdays = computed(() => Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale.value, { weekday: 'short' }).slice(0, 2).toLowerCase()))

const months = computed(() => {
  const today = monthDayNumber(new Date())
  const from = monthDayNumber(props.rangeStart)
  const to = monthDayNumber(props.rangeEnd)
  return Array.from({ length: props.count }, (_, i) => {
    const first = firstOfMonth(props.month, i)
    return {
      key: monthDayKey(first),
      label: first.toLocaleDateString(locale.value, { month: 'long', year: 'numeric' }).replace(' de ', ' '),
      weeks: monthWeeks(first).map((week) =>
        week.map((d, dow) => {
          if (!d) return null
          const key = monthDayKey(d)
          const n = monthDayNumber(d)
          const close = props.closes.get(key) ?? null
          const onScreen = n >= from && n <= to
          return {
            date: d,
            key,
            num: d.getDate(),
            weekend: dow >= 5,
            today: n === today,
            past: n < today,
            onScreen,
            // The band ends where the range does, or at the edge of the row.
            bandStart: onScreen && (n === from || dow === 0 || d.getDate() === 1),
            bandEnd: onScreen && (n === to || dow === 6 || !week[dow + 1]),
            marked: props.marked.has(key),
            markStyle: markedDayStyle(props.marked.get(key) ?? null, n < today),
            close,
            closeLabel: close ? CLOSE_WORDS[close]() : null,
            label: d.toLocaleDateString(locale.value, { weekday: 'long', day: 'numeric', month: 'long' }),
          }
        }),
      ),
    }
  })
})
type Cell = NonNullable<(typeof months.value)[number]['weeks'][number][number]>
function dayClass(d: Cell) {
  if (d.marked) {
    const ring = d.today ? 'shadow-[inset_0_0_0_1.5px_rgb(var(--color-brand)),inset_0_0_0_2.5px_rgb(var(--color-surface))]' : ''
    if (d.markStyle) return [ring, d.past ? 'font-medium' : 'font-medium text-[rgb(var(--mark-on))]']
    return [ring, d.past ? 'bg-brand-tintBorder font-medium text-brand-text' : 'bg-brand font-medium text-brand-on']
  }
  if (d.today) return 'bg-brand font-semibold text-brand-on'
  return d.weekend ? 'text-ink-faint hover:bg-surface-subtle' : 'text-ink-700 hover:bg-surface-subtle'
}

const patientSummary = usePatientMonthsSummary()
const summary = computed(() => patientSummary(props.counts, props.markedState))

const WEEK_JUMPS = [1, 2, 3, 4, 6, 8, 10, 12]
</script>

<template>
  <div class="flex flex-col gap-3.5">
    <section v-for="(m, i) in months" :key="i" data-cy="month-column-month" :data-month="m.key">
      <div class="flex h-7 items-center">
        <button
          type="button"
          class="flex h-7 min-w-0 items-center gap-1.5 rounded-ctlSm px-1 text-[12.5px] font-medium text-ink-900 hover:bg-surface-subtle touch:h-10"
          :aria-expanded="!folded[i]"
          :title="folded[i] ? t(`Unfold ${m.label}`, `Desplegar ${m.label}`) : t(`Fold ${m.label}`, `Plegar ${m.label}`)"
          data-cy="month-column-fold"
          @click="toggleFolded(i)"
        >
          <span class="truncate">{{ m.label }}</span>
          <svg width="9" height="6" viewBox="0 0 11 7" fill="none" class="shrink-0 text-ink-muted transition-transform" :class="folded[i] ? '-rotate-90' : ''" aria-hidden="true"><path d="M1 1L5.5 6L10 1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <template v-if="i === 0">
          <span class="grow" />
          <button type="button" class="flex h-7 w-7 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-10 touch:w-10" :aria-label="t('Previous month', 'Mes anterior')" data-cy="month-column-prev" @click="emit('shift', -1)">
            <svg width="7" height="11" viewBox="0 0 7 11" fill="none" aria-hidden="true"><path d="M6 1L1 5.5L6 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
          <button type="button" class="flex h-7 w-7 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-10 touch:w-10" :aria-label="t('Next month', 'Mes siguiente')" data-cy="month-column-next" @click="emit('shift', 1)">
            <svg width="7" height="11" viewBox="0 0 7 11" fill="none" aria-hidden="true"><path d="M1 1L6 5.5L1 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
        </template>
      </div>
      <div v-if="!folded[i]" class="mt-1" role="group" :aria-label="m.label">
        <div class="grid grid-cols-7 text-center" aria-hidden="true">
          <span v-for="w in weekdays" :key="w" class="h-5 text-[10.5px] leading-5 text-ink-faint">{{ w }}</span>
        </div>
        <div class="grid gap-y-0.5">
          <div v-for="(week, wi) in m.weeks" :key="wi" class="grid grid-cols-7">
            <template v-for="(d, di) in week" :key="di">
              <div
                v-if="d"
                class="relative flex h-7 items-center justify-center"
                :class="[d.onScreen ? 'bg-chip-bg' : '', d.bandStart ? 'rounded-l-ctl' : '', d.bandEnd ? 'rounded-r-ctl' : '']"
                :title="d.closeLabel ? `${d.label} · ${d.closeLabel}` : undefined"
              >
                <button
                  type="button"
                  class="flex h-[26px] w-[26px] items-center justify-center rounded-[7px] tabular-nums text-[11.5px] leading-none"
                  :class="dayClass(d)"
                  :style="d.marked ? d.markStyle ?? undefined : undefined"
                  :aria-label="[d.marked ? t(`${d.label}, has a visit`, `${d.label}, tiene cita`) : d.label, d.closeLabel].filter(Boolean).join(', ')"
                  :aria-current="d.today ? 'date' : undefined"
                  :data-day="d.key"
                  :data-on-screen="d.onScreen || undefined"
                  :data-marked="d.marked || undefined"
                  :data-mark-color="d.marked ? marked.get(d.key) ?? undefined : undefined"
                  data-cy="month-column-day"
                  @click="emit('pick', d.date)"
                >
                  {{ d.num }}
                </button>
                <span v-if="d.close" class="pointer-events-none absolute bottom-0 left-1/2 h-1 w-1 -translate-x-1/2 translate-y-px rounded-pill ring-1 ring-surface" :class="CLOSE_DOT[d.close]" :data-close="d.close" data-cy="month-column-close" aria-hidden="true" />
              </div>
              <span v-else />
            </template>
          </div>
        </div>
      </div>
    </section>

    <!-- The hovered patient's line takes the week jumps' place while the
         pointer is on a visit: one height for both, so nothing under them
         moves each time the pointer crosses a block. -->
    <div v-if="patientName" class="flex h-[50px] items-start gap-2 px-1 pt-1.5" data-cy="month-column-patient">
      <span class="mt-[5px] h-2 w-2 shrink-0 rounded-full bg-brand" :style="patientColor ? { background: patientColor } : undefined" aria-hidden="true" />
      <span class="min-w-0">
        <span class="block truncate text-[12.5px] font-medium leading-[18px] text-ink-900" :class="privacy ? 'select-none blur-sm' : ''">{{ patientName }}</span>
        <span class="block truncate text-[11.5px] leading-[17px] text-ink-muted" :title="summary">{{ summary }}</span>
      </span>
    </div>
    <div v-else class="h-[50px] touch:h-auto" data-cy="month-column-weeks">
      <p class="px-1 text-[11.5px] text-ink-muted">{{ t('Jump weeks from today', 'Saltar semanas desde hoy') }}</p>
      <div class="mt-1 flex justify-between">
        <button
          v-for="n in WEEK_JUMPS"
          :key="n"
          type="button"
          class="flex h-[26px] w-6 items-center justify-center rounded-ctlSm tabular-nums text-[12px] text-ink-700 hover:bg-surface-subtle hover:text-ink-900 touch:h-10"
          :aria-label="n === 1 ? t('In 1 week', 'Dentro de 1 semana') : t(`In ${n} weeks`, `Dentro de ${n} semanas`)"
          :title="n === 1 ? t('In 1 week', 'Dentro de 1 semana') : t(`In ${n} weeks`, `Dentro de ${n} semanas`)"
          :data-weeks="n"
          data-cy="month-column-jump"
          @click="emit('weeks', n)"
        >
          {{ n }}
        </button>
      </div>
    </div>
  </div>
</template>
