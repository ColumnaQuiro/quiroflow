<script setup lang="ts">
// Relative, not ~/: mobile/ imports this directory too.
import { calendarBlockColors } from '../../utils/calendarPalette'

// The month as one row over the grid, shown while the calendar is expanded
// (useCalendarWide). A row and not the little month square beside the grid:
// that took a column's width, which is exactly what the week's room columns
// are short of. It is 44px of height instead.
//
// The days of the week on screen are banded. Hovering a visit marks the days
// that patient comes this month, each in its visit's appointment-type colour
// (filled ahead of today, pale before it; a day with two visits takes the
// first one's colour, the visit they walk in for), and
// the patient stays marked when the pointer leaves the visit, so it can move
// up here to read them, until another visit is hovered or the × clears it.

const props = withDefaults(defineProps<{
  /** Any day of the month to draw. */
  month: Date
  /** The first and last day the grid shows. */
  rangeStart: Date
  rangeEnd: Date
  /** The marked patient's visit days: date key (YYYY-MM-DD) to the colour of
   *  that day's first visit's type, null where it has none (brand purple). */
  marked: Map<string, string | null>
  patientName: string | null
  /** Whether the marked patient's visits have arrived. */
  markedState: 'ready' | 'loading' | 'failed'
  /** The calendar's privacy mode: the name is blurred as on the blocks. */
  privacy?: boolean
  /** Hovering a visit marks its patient here (the person's "Marcar los días
   *  del paciente", utils/calendarView). Off, the hint that says so goes too. */
  markOnHover?: boolean
}>(), { privacy: false, markOnHover: true })
const emit = defineEmits<{ pick: [day: Date]; shift: [months: -1 | 1]; clear: [] }>()

const t = useT()
const LETTERS_ES = ['L', 'M', 'X', 'J', 'V', 'S', 'D']
const LETTERS_EN = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const dayNumber = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5)

const monthLabel = computed(() => props.month.toLocaleDateString(t('en-GB', 'es-ES'), { month: 'short' }).replace('.', ''))
const monthLong = computed(() => props.month.toLocaleDateString(t('en-GB', 'es-ES'), { month: 'long', year: 'numeric' }))

const days = computed(() => {
  const y = props.month.getFullYear()
  const m = props.month.getMonth()
  const count = new Date(y, m + 1, 0).getDate()
  const today = dayNumber(new Date())
  const from = dayNumber(props.rangeStart)
  const to = dayNumber(props.rangeEnd)
  const letters = t(LETTERS_EN.join(''), LETTERS_ES.join('')).split('')
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(y, m, i + 1)
    const n = dayNumber(d)
    const dow = (d.getDay() + 6) % 7
    return {
      date: d,
      key: key(d),
      num: i + 1,
      letter: letters[dow],
      weekend: dow >= 5,
      today: n === today,
      past: n < today,
      onScreen: n >= from && n <= to,
      marked: props.marked.has(key(d)),
      markStyle: markStyle(props.marked.get(key(d)) ?? null, n < today),
      label: d.toLocaleDateString(t('en-GB', 'es-ES'), { weekday: 'long', day: 'numeric', month: 'long' }),
    }
  })
})

// A marked day in its type's colour, as the grid paints the visit: solid
// ahead of today with the text the block would use on it, a pale tint of it
// before today. No usable colour: the brand classes in the template.
function markStyle(color: string | null, past: boolean): Record<string, string> | null {
  const c = calendarBlockColors(color)
  if (!c) return null
  if (past) return { background: `color-mix(in srgb, ${c.fill} 32%, rgb(var(--color-surface)))`, color: 'rgb(var(--color-ink-900))' }
  // The text colour goes through a variable (as AppointmentBlock's --appt-on),
  // read by the class in the template.
  return { background: c.fill, '--mark-on': c.text }
}

const markedCount = computed(() => days.value.filter((d) => d.marked).length)
const summary = computed(() => {
  if (props.markedState === 'loading') return t('Looking up their visits…', 'Buscando sus citas…')
  if (props.markedState === 'failed') return t('Could not load their visits', 'No se han podido cargar sus citas')
  const n = markedCount.value
  return t(`${n} ${n === 1 ? 'visit' : 'visits'} in ${monthLabel.value}`, `${n} ${n === 1 ? 'cita' : 'citas'} en ${monthLabel.value}`)
})
</script>

<template>
  <div class="hidden h-11 shrink-0 items-center gap-2 border-b border-line bg-surface pl-2.5 pr-4 md:flex lg:pr-5" data-cy="calendar-month-strip">
    <button type="button" class="flex h-7 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle" :aria-label="t('Previous month', 'Mes anterior')" @click="emit('shift', -1)">
      <svg width="7" height="11" viewBox="0 0 7 11" fill="none" aria-hidden="true"><path d="M6 1L1 5.5L6 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>
    <span class="w-9 shrink-0 text-center text-[13px] font-normal capitalize text-ink-900" :title="monthLong">{{ monthLabel }}</span>
    <button type="button" class="flex h-7 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle" :aria-label="t('Next month', 'Mes siguiente')" @click="emit('shift', 1)">
      <svg width="7" height="11" viewBox="0 0 7 11" fill="none" aria-hidden="true"><path d="M1 1L6 5.5L1 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>

    <div class="ml-1 flex min-w-0 overflow-x-auto [scrollbar-width:none]" role="group" :aria-label="monthLong">
      <div
        v-for="d in days"
        :key="d.key"
        class="flex h-10 w-[30px] shrink-0 flex-col items-center justify-center gap-px"
        :class="d.onScreen ? 'bg-brand-tint' : ''"
      >
        <span class="text-[9.5px] font-normal leading-none" :class="d.weekend ? 'text-ink-faint' : 'text-ink-muted'" aria-hidden="true">{{ d.letter }}</span>
        <button
          type="button"
          class="flex h-[22px] w-[22px] items-center justify-center rounded-pill tabular-nums text-[11px] leading-none"
          :class="[
            d.marked ? (d.markStyle ? (d.past ? 'font-semibold' : 'font-normal text-[rgb(var(--mark-on))]') : d.past ? 'bg-brand-tintBorder font-semibold text-brand-text' : 'bg-brand font-normal text-brand-on') : d.today ? 'font-semibold text-brand-text' : d.weekend ? 'text-ink-faint hover:bg-surface-subtle' : 'text-ink-600 hover:bg-surface-subtle',
            d.today ? 'ring-[1.5px] ring-brand' : '',
            d.today && d.marked ? 'ring-offset-1 ring-offset-surface' : '',
          ]"
          :aria-label="d.marked ? t(`${d.label}, has a visit`, `${d.label}, tiene cita`) : d.label"
          :style="d.marked ? d.markStyle ?? undefined : undefined"
          :aria-current="d.today ? 'date' : undefined"
          :data-marked="d.marked || undefined"
          :data-mark-color="d.marked ? marked.get(d.key) ?? undefined : undefined"
          data-cy="month-strip-day"
          @click="emit('pick', d.date)"
        >
          {{ d.num }}
        </button>
      </div>
    </div>

    <span class="grow" />

    <div v-if="patientName" class="flex min-w-0 shrink items-center gap-2 rounded-ctl border border-brand-tintBorder bg-brand-tint py-1 pl-3 pr-1 text-[12.5px]" data-cy="month-strip-patient">
      <span class="truncate font-normal text-brand-text" :class="privacy ? 'select-none blur-sm' : ''">{{ patientName }}</span>
      <span class="shrink-0 whitespace-nowrap text-ink-600">{{ summary }}</span>
      <button type="button" class="flex h-6 w-6 shrink-0 items-center justify-center rounded-pill text-ink-500 hover:bg-surface" :aria-label="t('Stop marking this patient', 'Dejar de marcar a este paciente')" @click="emit('clear')">
        <UiCloseIcon />
      </button>
    </div>
    <span v-else-if="markOnHover" class="hidden shrink-0 text-[12px] text-ink-muted xl:inline">{{ t('Hover a visit to see the days that patient comes', 'Pasa el ratón por una cita para ver qué días viene ese paciente') }}</span>
  </div>
</template>
