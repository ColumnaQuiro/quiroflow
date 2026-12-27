<script setup lang="ts">
// The agenda's month: the web calendar's Month view on a phone. Each day says
// how many visits it has and, as a line, how full it is beside the hours
// worked (composables/useMonthOccupancy); a tap opens that day.
import type { BusinessHours } from '../../utils/businessHours'
import { hoursLabel } from '../../utils/monthOccupancy'
import { occupancyTone, useMonthOccupancy } from '../../composables/useMonthOccupancy'

const props = defineProps<{
  month: Date
  clinicId: string
  clinicHours: BusinessHours | null | undefined
  practitioners: { id: string; full_name: string; business_hours: BusinessHours | null }[]
  /** YYYY-MM-DD at the clinic. */
  today: string
}>()
const emit = defineEmits<{ openDay: [date: string] }>()
const t = useT()
const { days, totals, inMonth, loading, failed, load } = useMonthOccupancy(props)

const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const weekdays = computed(() => [t('Mon', 'Lun'), t('Tue', 'Mar'), t('Wed', 'Mié'), t('Thu', 'Jue'), t('Fri', 'Vie'), t('Sat', 'Sáb'), t('Sun', 'Dom')])
const dayLabel = (d: Date) => d.toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'long', day: 'numeric', month: 'long' })
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto pb-6" data-cy="agenda-month" :data-ready="loading ? undefined : 'true'">
    <p class="flex flex-wrap gap-x-4 px-4 py-2.5 text-[13px] text-ink-muted md:px-5" data-cy="agenda-month-totals">
      <span><span class="text-ink-900">{{ totals.visits }}</span> {{ t('visits', 'citas') }}</span>
      <span v-if="totals.share !== null"><span class="text-ink-900">{{ formatPercent(totals.share, 1) }}</span> {{ t('booked', 'ocupado') }}</span>
      <span v-if="totals.free !== null"><span class="text-ink-900">{{ hoursLabel(totals.free) }}</span> {{ t('free', 'libres') }}</span>
      <span v-else>{{ t('Set working hours in Settings › Team to see how full each day is.', 'Pon los horarios en Ajustes › Equipo para ver la ocupación de cada día.') }}</span>
    </p>
    <div v-if="failed" class="flex items-center gap-2 px-4 text-[13px] text-danger-text" role="alert">
      <span class="flex-1">{{ t('The month could not be loaded.', 'No se ha podido cargar el mes.') }}</span>
      <AppButton variant="quiet" @click="load">{{ t('Try again', 'Reintentar') }}</AppButton>
    </div>
    <div class="grid grid-cols-7">
      <span v-for="w in weekdays" :key="w" class="pb-1.5 text-center text-[12px] text-ink-muted">{{ w }}</span>
      <button
        v-for="d in days"
        :key="keyOf(d.day)"
        type="button"
        class="flex min-h-[76px] min-w-0 flex-col items-center gap-1 border-t border-line-row px-1 pb-2 pt-1.5 active:bg-surface-subtle md:min-h-[96px]"
        :class="inMonth(d.day) ? '' : 'opacity-40'"
        :aria-label="`${dayLabel(d.day)}: ${d.visits} ${t('visits', 'citas')}${d.share !== null ? `, ${formatPercent(d.share, 1)} ${t('booked', 'ocupado')}` : ''}${d.freeMin !== null ? `, ${hoursLabel(d.freeMin)} ${t('free', 'libres')}` : ''}`"
        data-cy="agenda-month-day"
        :data-day="keyOf(d.day)"
        @click="emit('openDay', keyOf(d.day))"
      >
        <span class="flex h-7 w-7 items-center justify-center rounded-full text-[14px] tabular-nums" :class="keyOf(d.day) === today ? 'bg-brand text-brand-on' : d.capacityMin === 0 ? 'text-ink-faint' : 'text-ink-900'">{{ d.day.getDate() }}</span>
        <UiSkeleton v-if="loading" class="h-1 w-full rounded-full" />
        <template v-else>
          <span class="text-[12px] leading-none tabular-nums text-ink-muted">{{ d.visits || '' }}&nbsp;</span>
          <span v-if="d.share !== null && d.capacityMin" class="mt-auto h-1 w-full overflow-hidden rounded-full bg-chip-bg" aria-hidden="true">
            <span class="block h-full rounded-full" :class="occupancyTone(d)" :style="{ width: `${Math.max(d.share * 100, d.bookedMin ? 4 : 0)}%` }" />
          </span>
        </template>
      </button>
    </div>
  </div>
</template>
