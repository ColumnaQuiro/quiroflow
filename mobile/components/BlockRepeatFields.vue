<script setup lang="ts">
// How a new block or band repeats, the web's choices
// (components/calendar/AvailabilityBlockModal.vue): read off the chosen day
// ("Cada semana, el jueves"), or "Personalizado…". What the sheet needs of it
// is the days it falls on (utils/blockRepeat): a repeated block is saved as
// one row per day sharing a series_id.
import { BLOCK_REPEAT_MAX, blockAddDays, blockRepeatDays, type BlockRepeatRule, type BlockRepeatUnit } from '../../utils/blockRepeat'

const props = defineProps<{ day: string; band: boolean }>()
/** The days it falls on, the first included; empty while the rule is not finished. */
const days = defineModel<string[]>('days', { required: true })

const t = useT()
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const at = (key: string) => new Date(`${key}T12:00`)

type Choice = 'none' | 'day' | 'week' | 'week2' | 'month' | 'custom'
const repeat = ref<Choice>('none')
const customUnit = ref<BlockRepeatUnit>('week')
const every = ref(1)
const weekdays = ref<number[]>([])
const until = ref('')
// "Sin fecha de fin" still stops somewhere, since every day is a row: a year.
const noEnd = ref(false)

const weekday = computed(() => at(props.day).getDay())
const weekdayName = computed(() => at(props.day).toLocaleDateString(locale.value, { weekday: 'long' }))
const dayOfMonth = computed(() => at(props.day).getDate())
const options = computed<{ value: Choice; label: string }[]>(() => [
  { value: 'none', label: t('Does not repeat', 'No se repite') },
  { value: 'day', label: t('Every day', 'Cada día') },
  { value: 'week', label: t(`Every week, on ${weekdayName.value}`, `Cada semana, el ${weekdayName.value}`) },
  { value: 'week2', label: t(`Every 2 weeks, on ${weekdayName.value}`, `Cada 2 semanas, el ${weekdayName.value}`) },
  { value: 'month', label: t(`Every month, on day ${dayOfMonth.value}`, `Cada mes, el día ${dayOfMonth.value}`) },
  { value: 'custom', label: t('Custom…', 'Personalizado…') },
])
watch(repeat, (choice, previous) => {
  if (choice === 'none') return
  if (choice === 'custom') {
    customUnit.value = previous === 'day' ? 'day' : previous === 'month' ? 'month' : 'week'
    every.value = previous === 'week2' ? 2 : 1
  }
  if (!weekdays.value.length) weekdays.value = [weekday.value]
  const monthly = choice === 'month' || (choice === 'custom' && customUnit.value === 'month')
  if (!until.value || until.value < props.day) until.value = blockAddDays(props.day, monthly ? 182 : 28)
})
// Monday first. 5 Jan 2026 was a Monday.
const weekdayOptions = computed(() =>
  [1, 2, 3, 4, 5, 6, 0].map((w) => {
    const d = new Date(2026, 0, 4 + (w === 0 ? 7 : w), 12)
    return { value: w, short: d.toLocaleDateString(locale.value, { weekday: 'narrow' }), long: d.toLocaleDateString(locale.value, { weekday: 'long' }) }
  }),
)
function toggleWeekday(w: number) {
  weekdays.value = weekdays.value.includes(w) ? weekdays.value.filter((x) => x !== w) : [...weekdays.value, w]
}
const rule = computed<BlockRepeatRule | null>(() => {
  const last = noEnd.value ? blockAddDays(props.day, 365) : until.value
  switch (repeat.value) {
    case 'day':
      return { unit: 'day', every: 1, until: last }
    case 'week':
      return { unit: 'week', every: 1, weekdays: [weekday.value], until: last }
    case 'week2':
      return { unit: 'week', every: 2, weekdays: [weekday.value], until: last }
    case 'month':
      return { unit: 'month', every: 1, until: last }
    case 'custom':
      return { unit: customUnit.value, every: Number(every.value) || 1, weekdays: customUnit.value === 'week' ? weekdays.value : undefined, until: last }
    default:
      return null
  }
})
const problem = computed(() => {
  if (repeat.value === 'none') return ''
  if (repeat.value === 'custom' && customUnit.value === 'week' && !weekdays.value.length) return t('Choose at least one day of the week.', 'Elige al menos un día de la semana.')
  if (!noEnd.value && (!until.value || until.value < props.day)) return t('The repeat must end on or after the first day.', 'La repetición debe terminar el primer día o después.')
  return ''
})
watch([rule, problem, () => props.day], () => {
  days.value = problem.value || !props.day ? [] : rule.value ? blockRepeatDays(props.day, rule.value) : [props.day]
}, { immediate: true })

const summary = computed(() => {
  const n = days.value.length
  if (!rule.value || !n) return ''
  if (n === 1) return props.band ? t('1 band, on the first day only.', '1 franja, solo el primer día.') : t('1 block, on the first day only.', '1 bloqueo, solo el primer día.')
  const short = (key: string) => at(key).toLocaleDateString(locale.value, { day: 'numeric', month: 'short', year: 'numeric' })
  const first = short(days.value[0]!)
  const last = short(days.value[n - 1]!)
  const span = props.band ? t(`${n} bands, from ${first} to ${last}.`, `${n} franjas, del ${first} al ${last}.`) : t(`${n} blocks, from ${first} to ${last}.`, `${n} bloqueos, del ${first} al ${last}.`)
  const capped = n >= BLOCK_REPEAT_MAX ? ` ${t('That is the most one series can hold.', 'Es el máximo de una serie.')}` : ''
  const open = noEnd.value && n < BLOCK_REPEAT_MAX ? ` ${t('With no end date, a year of them is created.', 'Sin fecha de fin se crea un año.')}` : ''
  return span + capped + open
})
const field = 'h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-2.5 text-[15px] text-ink-900'
</script>

<template>
  <div class="flex flex-col gap-2">
    <label class="flex flex-col gap-1 text-[13px] font-normal text-ink-muted">
      {{ t('Repeat', 'Repetir') }}
      <select v-model="repeat" :class="field" data-cy="block-repeat">
        <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
    </label>
    <template v-if="repeat !== 'none'">
      <template v-if="repeat === 'custom'">
        <div class="flex items-center gap-2 text-[14px] text-ink-700">
          <span>{{ t('Every', 'Cada') }}</span>
          <input v-model.number="every" type="number" min="1" max="52" inputmode="numeric" class="w-16" :class="field" :aria-label="t('Every', 'Cada')" data-cy="block-repeat-every" />
          <select v-model="customUnit" class="flex-1" :class="field" :aria-label="t('Repeat unit', 'Unidad de repetición')" data-cy="block-repeat-unit">
            <option value="day">{{ every === 1 ? t('day', 'día') : t('days', 'días') }}</option>
            <option value="week">{{ every === 1 ? t('week', 'semana') : t('weeks', 'semanas') }}</option>
            <option value="month">{{ every === 1 ? t('month', 'mes') : t('months', 'meses') }}</option>
          </select>
        </div>
        <div v-if="customUnit === 'week'" class="grid grid-cols-7 gap-1" role="group" :aria-label="t('Days of the week', 'Días de la semana')">
          <button
            v-for="w in weekdayOptions"
            :key="w.value"
            type="button"
            class="h-11 rounded-ctl border text-[14px]"
            :class="weekdays.includes(w.value) ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line-control bg-surface text-ink-700'"
            :aria-pressed="weekdays.includes(w.value)"
            :aria-label="w.long"
            data-cy="block-repeat-weekday"
            :data-weekday="w.value"
            @click="toggleWeekday(w.value)"
          >{{ w.short }}</button>
        </div>
      </template>
      <div class="flex items-center gap-2 text-[14px] text-ink-700">
        <span>{{ t('Until', 'Hasta') }}</span>
        <input v-if="!noEnd" v-model="until" type="date" :min="day" class="flex-1" :class="field" :aria-label="t('Until', 'Hasta')" data-cy="block-repeat-until" />
        <span v-else class="flex-1">{{ t('no end date', 'sin fecha de fin') }}</span>
        <button type="button" class="h-11 shrink-0 text-[14px] text-ink-700 underline decoration-line-control underline-offset-[3px]" data-cy="block-repeat-no-end" @click="noEnd = !noEnd">{{ noEnd ? t('Set an end date', 'Poner fecha de fin') : t('No end date', 'Sin fecha de fin') }}</button>
      </div>
      <p v-if="problem || summary" class="text-[13px]" :class="problem ? 'text-danger-text' : 'text-ink-muted'" data-cy="block-repeat-summary">{{ problem || summary }}</p>
    </template>
  </div>
</template>
