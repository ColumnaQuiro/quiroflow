<script setup lang="ts">
// "Ver agenda" from the checkout sheet's Próximas citas (8 Dec 2026, canvas
// C3): the practitioner's real day instead of a grid of times, so the next
// visit can go right after that morning's adjustments or a first visit. The
// week's days on top (a dot on the day the plan says they are due), the day
// under it with who is booked when, and the free times as dashed slots. A
// tap picks a time, and "Elegir" hands it back to the sheet, where Procesar
// books it with everything else. "Ir al calendario" is the whole agenda
// (usePlaceInCalendar), for a day with other practitioners in view.
//
// Swiping over the days moves a week; over the agenda, a day. The calendar
// icon opens the phone's own date picker.
import type { useNextVisitProposals } from '../composables/useNextVisitProposals'

const props = defineProps<{
  next: ReturnType<typeof useNextVisitProposals>
  /** YYYY-MM-DD the plan says they are due: where the sheet opens, marked with a dot. */
  dueDate: string
  /** Who and which plan, under the title. */
  sub: string
  /** Practitioner, type and length. */
  what: string
}>()
const emit = defineEmits<{
  pick: [at: Date]
  calendar: [date: string]
  close: []
}>()

const t = useT()
const { context } = usePractitionerContext()
const tz = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const todayKey = computed(() => clinicDateOf(new Date(), tz.value))

const date = ref(props.dueDate < todayKey.value ? todayKey.value : props.dueDate)
const picked = ref<number | null>(null)
const loading = ref(true)
const agenda = ref<Awaited<ReturnType<typeof props.next.dayAgenda>>>(null)

const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale.value, { ...o, timeZone: 'UTC' }).replace('.', '')
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const monthLabel = computed(() => capital(fmt(date.value, { month: 'short', year: 'numeric' })))
// Monday to Friday of the week shown, and the weekend only where they work.
const week = computed(() => {
  const dow = new Date(`${date.value}T00:00:00Z`).getUTCDay()
  const monday = addDaysToDate(date.value, -((dow + 6) % 7))
  return Array.from({ length: 7 }, (_, i) => addDaysToDate(monday, i)).filter((d, i) => i < 5 || props.next.worksOn(d))
})
const works = computed(() => props.next.worksOn(date.value))

let reading = 0
async function read() {
  const mine = ++reading
  loading.value = true
  picked.value = null
  const a = await props.next.dayAgenda(date.value)
  if (mine !== reading) return
  agenda.value = a
  loading.value = false
}
watch(date, read, { immediate: true })

function go(d: string) {
  date.value = d < todayKey.value ? todayKey.value : d
}
function onDatePicked(e: Event) {
  const v = (e.target as HTMLInputElement).value
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) go(v)
}
const picker = ref<HTMLInputElement | null>(null)
function openPicker() {
  try {
    picker.value?.showPicker()
  } catch {
    picker.value?.focus()
  }
}

// The rows: each time of the day the practitioner works, with whoever is
// booked at it. A time before now is not offered.
const rows = computed(() => {
  const a = agenda.value
  if (!a) return []
  const now = Date.now()
  return a.times
    .filter((x) => x.state !== 'closed' || a.visits.some((v) => v.start <= x.at.getTime() && v.end > x.at.getTime()))
    .map((x) => {
      const at = x.at.getTime()
      const here = a.visits.filter((v) => v.start <= at && v.end > at)
      return { at: x.at, state: x.state, labels: here.map((v) => v.label), offer: x.state === 'free' && at > now }
    })
})
const time = (d: Date) => clockLabel(clinicTimeLabel(d, tz.value))
const pickedLabel = computed(() => (picked.value === null ? '' : `${fmt(date.value, { weekday: 'short', day: 'numeric', month: 'short' })} · ${time(new Date(picked.value))}`))

// Swipes: a week over the days, a day over the agenda.
let start: { x: number; y: number; at: number } | null = null
function onStart(e: TouchEvent) {
  const f = e.touches[0]
  start = e.touches.length === 1 && f ? { x: f.clientX, y: f.clientY, at: Date.now() } : null
}
function onEnd(e: TouchEvent, days: number) {
  const s = start
  start = null
  const f = e.changedTouches[0]
  if (!s || !f) return
  const dx = f.clientX - s.x
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(f.clientY - s.y) * 2 || Date.now() - s.at > 600) return
  go(addDaysToDate(date.value, dx < 0 ? days : -days))
}
</script>

<template>
  <div class="fixed inset-0 z-[60] flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="next-visit-agenda" data-no-swipe-back v-backdrop-close="() => emit('close')">
    <div
      v-sheet-drag="() => emit('close')"
      class="flex h-[92%] w-full flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-popover md:h-[88%] md:max-w-[520px] md:rounded-[18px]"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Next visit', 'Próxima cita')"
    >
      <div class="mx-auto mb-1 mt-2 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <div class="flex shrink-0 items-start gap-1 px-2">
        <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-900 active:bg-surface-subtle" :aria-label="t('Back', 'Volver')" data-cy="next-visit-agenda-back" @click="emit('close')">
          <AppChevron dir="left" :size="22" />
        </button>
        <div class="min-w-0 flex-1 py-1">
          <h2 class="text-[18px] font-semibold tracking-[-0.01em] text-ink-900">{{ t('Next visit', 'Próxima cita') }}</h2>
          <p class="truncate text-[13px] text-ink-muted">{{ sub }}</p>
        </div>
      </div>

      <div class="flex shrink-0 items-center justify-between gap-2 px-4 pt-1">
        <p class="min-w-0 truncate text-[13px] text-ink-muted">{{ what }}</p>
        <div class="relative shrink-0">
          <button type="button" class="flex h-9 items-center gap-1.5 rounded-[10px] px-2.5 text-[13.5px] font-medium text-ink-900 active:bg-surface-subtle" :aria-label="t(`${monthLabel}. Choose a date`, `${monthLabel}. Elegir fecha`)" data-cy="next-visit-agenda-date" @click="openPicker">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
            {{ monthLabel }}
          </button>
          <input ref="picker" type="date" :min="todayKey" :value="date" class="pointer-events-none absolute inset-0 h-full w-full opacity-0" tabindex="-1" aria-hidden="true" @change="onDatePicked" />
        </div>
      </div>

      <!-- The week: a swipe moves it a week -->
      <div class="grid shrink-0 gap-1.5 px-4 pt-2" :style="{ gridTemplateColumns: `repeat(${week.length}, minmax(0, 1fr))` }" role="group" :aria-label="t('Day', 'Día')" data-cy="next-visit-agenda-days" @touchstart.passive="onStart" @touchend.passive="onEnd($event, 7)">
        <button
          v-for="d in week"
          :key="d"
          type="button"
          class="flex h-[56px] flex-col items-center justify-center rounded-[10px] border text-[12px]"
          :class="d === date ? 'border-ink-900 bg-ink-900 text-surface' : !next.worksOn(d) || d < todayKey ? 'border-line-faint bg-surface-subtle text-ink-faint' : 'border-line-control text-ink-muted'"
          :disabled="d < todayKey"
          :aria-pressed="d === date"
          :data-cy="`next-visit-agenda-day-${d}`"
          @click="go(d)"
        >
          {{ fmt(d, { weekday: 'short' }) }}
          <b class="text-[16px] font-semibold" :class="d === date ? '' : 'text-ink-900'">{{ fmt(d, { day: 'numeric' }) }}</b>
          <span v-if="d === dueDate" class="mt-0.5 h-[5px] w-[5px] rounded-full" :class="d === date ? 'bg-surface' : 'bg-brand'" :title="t('Due', 'Le toca')" />
        </button>
      </div>

      <!-- The day: a swipe moves it a day -->
      <div class="mt-2 min-h-0 flex-1 overflow-y-auto border-t border-line-row px-4 pb-3" data-cy="next-visit-agenda-day" @touchstart.passive="onStart" @touchend.passive="onEnd($event, 1)">
        <div v-if="loading" class="space-y-1.5 pt-2"><UiSkeleton v-for="i in 8" :key="i" class="h-[30px] w-full rounded-[6px]" /></div>
        <p v-else-if="!works || !rows.length" class="pt-6 text-center text-[13.5px] text-ink-muted">{{ works ? t('Nothing free this day.', 'No hay huecos este día.') : t('They do not work this day.', 'No trabaja este día.') }}</p>
        <template v-else>
          <div v-for="r in rows" :key="r.at.getTime()" class="flex min-h-[32px] border-t border-line-faint first:border-t-0">
            <span class="w-11 shrink-0 pt-1.5 text-[11px] tabular-nums text-ink-faint">{{ time(r.at) }}</span>
            <div class="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
              <span v-for="(l, i) in r.labels" :key="i" class="truncate rounded-[4px] border-l-[3px] border-line-control bg-surface-subtle px-2 py-1 text-[11.5px] text-ink-muted">{{ l }}</span>
              <span v-if="r.state === 'busy' && !r.labels.length" class="truncate rounded-[4px] bg-surface-subtle px-2 py-1 text-[11.5px] text-ink-faint">{{ t('Blocked', 'Bloqueado') }}</span>
              <button
                v-if="r.offer"
                type="button"
                class="flex h-[28px] items-center justify-between rounded-[6px] border-[1.5px] border-dashed px-2 text-left text-[12px]"
                :class="picked === r.at.getTime() ? 'border-brand bg-brand text-brand-on' : 'border-brand/60 text-brand-text'"
                :aria-pressed="picked === r.at.getTime()"
                data-cy="next-visit-agenda-slot"
                @click="picked = picked === r.at.getTime() ? null : r.at.getTime()"
              >
                <span class="tabular-nums">{{ time(r.at) }}</span>
                <span v-if="picked === r.at.getTime()" aria-hidden="true">✓</span>
              </button>
            </div>
          </div>
        </template>
      </div>

      <div class="flex shrink-0 flex-col gap-1 border-t border-line bg-surface px-4 pt-2.5" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)">
        <button type="button" class="flex h-[50px] items-center justify-center rounded-[12px] bg-brand px-4 text-[16px] font-medium text-brand-on disabled:opacity-50" :disabled="picked === null" data-cy="next-visit-agenda-pick" @click="picked !== null && emit('pick', new Date(picked))">
          <span class="truncate">{{ picked === null ? t('Pick a time', 'Elige una hora') : t(`Choose ${pickedLabel}`, `Elegir ${pickedLabel}`) }}</span>
        </button>
        <button type="button" class="flex h-11 items-center justify-center gap-1.5 rounded-[12px] text-[14px] text-ink-700 active:bg-surface-subtle" data-cy="next-visit-agenda-calendar" @click="emit('calendar', date)">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2.5 3.5h11v10h-11zM2.5 6.6h11M5.6 2v2M10.4 2v2" /></svg>
          {{ t('Go to the calendar', 'Ir al calendario') }}
        </button>
      </div>
    </div>
  </div>
</template>
