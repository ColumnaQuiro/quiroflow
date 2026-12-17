<script setup lang="ts">
// Relative, not ~/: mobile/ imports this directory too.
import { calendarBlockColors } from '../../utils/calendarPalette'
import type { MonthStripClose } from '../../utils/calendarList'

// The month as one row over the grid, shown while the calendar is expanded
// (useCalendarWide). A row and not the little month square beside the grid:
// that took a column's width, which is exactly what the week's room columns
// are short of. It is 44px of height instead.
//
// The days of the week on screen are banded. Hovering a visit marks the days
// that patient comes this month, each in its visit's appointment-type colour
// (filled ahead of today, pale before it; a day with two visits takes the
// first one's colour, the visit they walk in for), for as long as the visit
// stays hovered: the marks go when the pointer leaves it. The pill counts the
// month's visits still ahead ("Faltan 2 citas en dic").
//
// Since 6 Dec 2026 (canvas C) the strip shares its row with the range's
// counts, and the cash closes of the week on screen are a dot under each day
// (amber: not closed; red: closed with a difference; green: closed) instead
// of a chip per day. The weekday letters went to make room for the dot.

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
  /** Of the month's visits for the marked patient, those still ahead of now. */
  remaining?: number
  /** All of the month's visits for the marked patient. */
  total?: number
  /** The calendar's privacy mode: the name is blurred as on the blocks. */
  privacy?: boolean
  /** How the cash closed on each day of the week on screen, by date key. */
  closes?: Map<string, MonthStripClose>
}>(), { privacy: false, remaining: 0, total: 0, closes: () => new Map() })
const emit = defineEmits<{ pick: [day: Date]; shift: [months: -1 | 1] }>()

const t = useT()

const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const dayNumber = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5)

// The close in words, for the day's accessible name and its tooltip.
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

const monthLabel = computed(() => props.month.toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { month: 'short' }).replace('.', ''))
const monthLong = computed(() => props.month.toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { month: 'long', year: 'numeric' }))

const days = computed(() => {
  const y = props.month.getFullYear()
  const m = props.month.getMonth()
  const count = new Date(y, m + 1, 0).getDate()
  const today = dayNumber(new Date())
  const from = dayNumber(props.rangeStart)
  const to = dayNumber(props.rangeEnd)
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(y, m, i + 1)
    const n = dayNumber(d)
    const dow = (d.getDay() + 6) % 7
    const close = props.closes.get(key(d)) ?? null
    return {
      date: d,
      key: key(d),
      num: i + 1,
      weekend: dow >= 5,
      close,
      closeLabel: close ? CLOSE_WORDS[close]() : null,
      today: n === today,
      past: n < today,
      onScreen: n >= from && n <= to,
      marked: props.marked.has(key(d)),
      markStyle: markStyle(props.marked.get(key(d)) ?? null, n < today),
      label: d.toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'long', day: 'numeric', month: 'long' }),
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

// "Faltan 2 citas en dic": the visits still ahead this month. A month that is
// already over has none left, so it says how many it had instead.
const monthOver = computed(() => days.value.every((d) => d.past))
const summary = computed(() => {
  if (props.markedState === 'loading') return t('Looking up their visits…', 'Buscando sus citas…')
  if (props.markedState === 'failed') return t('Could not load their visits', 'No se han podido cargar sus citas')
  const m = monthLabel.value
  if (monthOver.value) {
    const n = props.total
    return t(`${n} ${n === 1 ? 'visit' : 'visits'} in ${m}`, `${n} ${n === 1 ? 'cita' : 'citas'} en ${m}`)
  }
  const n = props.remaining
  if (n === 0) return t(`No visits left in ${m}`, `No le quedan citas en ${m}`)
  return t(`${n} ${n === 1 ? 'visit' : 'visits'} left in ${m}`, `${n === 1 ? 'Falta' : 'Faltan'} ${n} ${n === 1 ? 'cita' : 'citas'} en ${m}`)
})
</script>

<template>
  <!-- The row it sits in (the calendar's status row) gives the height, the
       border and the padding. -->
  <div class="flex h-full min-w-0 items-center gap-1" data-cy="calendar-month-strip">
    <button type="button" class="flex h-7 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle" :aria-label="t('Previous month', 'Mes anterior')" @click="emit('shift', -1)">
      <svg width="7" height="11" viewBox="0 0 7 11" fill="none" aria-hidden="true"><path d="M6 1L1 5.5L6 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>
    <span class="w-9 shrink-0 text-center text-[13px] font-normal capitalize text-ink-900" :title="monthLong">{{ monthLabel }}</span>
    <button type="button" class="flex h-7 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle" :aria-label="t('Next month', 'Mes siguiente')" @click="emit('shift', 1)">
      <svg width="7" height="11" viewBox="0 0 7 11" fill="none" aria-hidden="true"><path d="M1 1L6 5.5L1 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>

    <div class="ml-1 flex min-w-0 overflow-x-auto [scrollbar-width:none]" role="group" :aria-label="monthLong">
      <div
        v-for="(d, i) in days"
        :key="d.key"
        class="flex h-[38px] w-6 shrink-0 flex-col items-center justify-center gap-[3px]"
        :class="[
          d.onScreen ? 'bg-chip-bg' : '',
          d.onScreen && !days[i - 1]?.onScreen ? 'rounded-l-ctlSm' : '',
          d.onScreen && !days[i + 1]?.onScreen ? 'rounded-r-ctlSm' : '',
        ]"
        :title="d.closeLabel ? `${d.label} · ${d.closeLabel}` : undefined"
      >
        <button
          type="button"
          class="flex h-[22px] w-[22px] items-center justify-center rounded-pill tabular-nums text-[11px] leading-none"
          :class="[
            d.marked ? (d.markStyle ? (d.past ? 'font-semibold' : 'font-normal text-[rgb(var(--mark-on))]') : d.past ? 'bg-brand-tintBorder font-semibold text-brand-text' : 'bg-brand font-normal text-brand-on') : d.today ? 'font-semibold text-brand-text' : d.weekend ? 'text-ink-faint hover:bg-surface-subtle' : 'text-ink-600 hover:bg-surface-subtle',
            // Today's ring is drawn inside the 22px circle. Outside, it made
            // the circle 25px in a 24px column, touching the grey band of the
            // day on screen beside it. Marked: the ring, then a surface gap.
            d.today && !d.marked ? 'shadow-[inset_0_0_0_1.5px_rgb(var(--color-brand))]' : '',
            d.today && d.marked ? 'shadow-[inset_0_0_0_1.5px_rgb(var(--color-brand)),inset_0_0_0_2.5px_rgb(var(--color-surface))]' : '',
          ]"
          :aria-label="[d.marked ? t(`${d.label}, has a visit`, `${d.label}, tiene cita`) : d.label, d.closeLabel].filter(Boolean).join(', ')"
          :style="d.marked ? d.markStyle ?? undefined : undefined"
          :aria-current="d.today ? 'date' : undefined"
          :data-marked="d.marked || undefined"
          :data-mark-color="d.marked ? marked.get(d.key) ?? undefined : undefined"
          data-cy="month-strip-day"
          @click="emit('pick', d.date)"
        >
          {{ d.num }}
        </button>
        <span class="h-1 w-1 rounded-pill" :class="d.close ? CLOSE_DOT[d.close] : ''" :data-close="d.close ?? undefined" data-cy="month-strip-close" aria-hidden="true" />
      </div>
    </div>

    <span class="grow" />

    <div v-if="patientName" class="flex min-w-0 shrink items-center gap-2 rounded-ctl border border-brand-tintBorder bg-brand-tint px-3 py-1 text-[12.5px]" data-cy="month-strip-patient">
      <span class="truncate font-normal text-brand-text" :class="privacy ? 'select-none blur-sm' : ''">{{ patientName }}</span>
      <span class="shrink-0 whitespace-nowrap text-ink-600">{{ summary }}</span>
    </div>
  </div>
</template>
