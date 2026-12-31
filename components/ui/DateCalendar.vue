<script setup lang="ts">
// The calendar UiDateInput opens: the days of a month, and from its title the
// months of a year and twelve years at a time, which is how a birth date is
// reached without going back month by month. Arrows move the day in focus,
// Page Up and Page Down the month.
import { addDays, addMonths, toDateKey } from '../../utils/localDates'
import { calendarDays, calendarWeekdays, monthFirst, monthName } from '../../utils/dateField'
import { uiLocaleTag } from '../../utils/uiLanguage'

type View = 'days' | 'months' | 'years'
const props = defineProps<{
  /** "YYYY-MM-DD", or "YYYY-MM" with `month`; '' for none. */
  value: string
  month?: boolean
  min?: string
  max?: string
  /** Opens on the years: a birth date not given yet. */
  startOnYears?: boolean
  /** Fills a phone's sheet, with targets for a finger. */
  touch?: boolean
}>()
const emit = defineEmits<{ pick: [value: string] }>()

const t = useT()
const { preference: lang } = useLang()
const root = ref<HTMLElement | null>(null)

// Opens on the value, else on today, moved inside the limits.
function startDay(): Date {
  let key = props.value || toDateKey(new Date())
  if (!props.value && props.min && key < props.min) key = props.min
  if (!props.value && props.max && key > props.max) key = props.max
  return new Date(`${key.length === 7 ? `${key}-01` : key}T00:00:00`)
}
const cursor = ref(startDay())
const view = ref<View>(props.month ? 'months' : props.startOnYears ? 'years' : 'days')
const year = computed(() => cursor.value.getFullYear())
const firstYear = computed(() => Math.floor(year.value / 12) * 12)
watch(() => props.value, () => (cursor.value = startDay()))

const outside = (from: string, to: string) => (!!props.min && to < props.min.slice(0, to.length)) || (!!props.max && from > props.max.slice(0, from.length))
const tone = (on: boolean, off: boolean, faint = false) =>
  on ? 'bg-ink-900 text-surface' : off ? 'cursor-not-allowed text-ink-faint3 line-through' : `${faint ? 'text-ink-muted' : 'text-ink-700'} hover:bg-surface-subtle`

const today = toDateKey(new Date())
const days = computed(() =>
  calendarDays(year.value, cursor.value.getMonth(), monthFirst(lang.value)).map((date) => {
    const key = toDateKey(date)
    const off = outside(key, key)
    return {
      key, off, on: key === props.value, today: key === today, focus: key === toDateKey(cursor.value),
      n: date.getDate(), tone: tone(key === props.value, off, date.getMonth() !== cursor.value.getMonth()),
      label: new Intl.DateTimeFormat(uiLocaleTag(lang.value), { dateStyle: 'full' }).format(date),
    }
  }),
)
const cells = computed(() =>
  Array.from({ length: 12 }, (_, i) => {
    const key = view.value === 'months' ? `${year.value}-${String(i + 1).padStart(2, '0')}` : String(firstYear.value + i)
    const off = outside(key, key)
    const on = props.value.slice(0, key.length) === key
    return { key, off, on, i, name: view.value === 'months' ? monthName(i, lang.value, 'short') : key, tone: tone(on, off) }
  }),
)
const title = computed(() =>
  view.value === 'days' ? `${monthName(cursor.value.getMonth(), lang.value)} ${year.value}` : view.value === 'months' ? String(year.value) : `${firstYear.value}–${firstYear.value + 11}`,
)

// The 31st moved to a shorter month stays in that month.
function moveMonths(n: number) {
  const first = addMonths(new Date(year.value, cursor.value.getMonth(), 1), n)
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  cursor.value = new Date(first.getFullYear(), first.getMonth(), Math.min(cursor.value.getDate(), last))
}
function step(n: 1 | -1) {
  moveMonths(n * (view.value === 'days' ? 1 : view.value === 'months' ? 12 : 144))
}
function pickCell(cell: { key: string; i: number }) {
  if (view.value === 'years') {
    moveMonths((Number(cell.key) - year.value) * 12)
    view.value = 'months'
  } else if (props.month) {
    emit('pick', cell.key)
  } else {
    moveMonths(cell.i - cursor.value.getMonth())
    view.value = 'days'
  }
}

function focusDay() {
  nextTick(() => root.value?.querySelector<HTMLElement>('[data-focus], [aria-pressed=true], [data-cell]:not(:disabled)')?.focus())
}
function onKeydown(event: KeyboardEvent) {
  if (view.value !== 'days') return
  const byDay = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
  const byMonth = { PageUp: -1, PageDown: 1 }[event.key]
  if (byDay) cursor.value = addDays(cursor.value, byDay)
  else if (byMonth) moveMonths(byMonth)
  else return
  event.preventDefault()
  focusDay()
}
defineExpose({ focusDay })
</script>

<template>
  <div ref="root" class="flex flex-col gap-2" @keydown="onKeydown">
    <div class="flex items-center justify-between">
      <button type="button" class="flex items-center gap-1 rounded-ctl px-2.5 text-[14.5px] font-semibold text-ink-900 hover:bg-surface-subtle" :class="touch ? 'h-12' : 'h-9'" :disabled="view === 'years'" data-cy="date-title" @click="view = view === 'days' ? 'months' : 'years'">
        {{ title }}
        <svg v-if="view !== 'years'" viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 10l4 4 4-4" /></svg>
      </button>
      <div class="flex">
        <button v-for="n in [-1, 1] as const" :key="n" type="button" class="flex items-center justify-center rounded-ctl text-ink-700 hover:bg-surface-subtle" :class="touch ? 'h-12 w-12' : 'h-9 w-9'" :aria-label="n < 0 ? t('Earlier dates', 'Fechas anteriores') : t('Later dates', 'Fechas siguientes')" :data-cy="n < 0 ? 'date-previous' : 'date-next'" @click="step(n)">
          <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="n < 0 ? 'M14 6l-6 6 6 6' : 'M10 6l6 6-6 6'" /></svg>
        </button>
      </div>
    </div>
    <div v-if="view === 'days'" class="grid grid-cols-7">
      <span v-for="(letter, i) in calendarWeekdays(lang)" :key="`w${i}`" class="pb-1 text-center text-[12px] leading-[22px] text-ink-muted" aria-hidden="true">{{ letter }}</span>
      <button v-for="d in days" :key="d.key" type="button" class="relative rounded-ctl tabular-nums" :class="[touch ? 'h-12 text-[15px]' : 'h-9 text-[13.5px]', d.tone]" :disabled="d.off" :aria-pressed="d.on" :aria-label="d.label" :aria-current="d.today ? 'date' : undefined" :tabindex="d.focus ? 0 : -1" :data-focus="d.focus || undefined" :data-day="d.key" @click="emit('pick', d.key)">
        {{ d.n }}
        <span v-if="d.today" class="absolute bottom-1 left-1/2 -ml-0.5 h-1 w-1 rounded-full bg-current" aria-hidden="true" />
      </button>
    </div>
    <div v-else class="grid grid-cols-3 gap-1">
      <button v-for="c in cells" :key="c.key" type="button" class="h-12 rounded-ctl text-[14px] tabular-nums" :class="c.tone" :disabled="c.off" :aria-pressed="c.on" data-cell :data-day="c.key" @click="pickCell(c)">{{ c.name }}</button>
    </div>
  </div>
</template>
