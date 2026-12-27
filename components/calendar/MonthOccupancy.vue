<script setup lang="ts">
import { occupancyTone as tone, useMonthOccupancy } from '~/composables/useMonthOccupancy'
import type { BusinessHours } from '~/utils/businessHours'
import { hoursLabel } from '~/utils/monthOccupancy'

// The calendar's Month view: a month of days, each with how full it is and
// how much time is still free, so the gaps show at a glance where the week
// view only ever showed seven days. A day opens in the Day view. The figures
// are read by composables/useMonthOccupancy.ts, which the app's month shares;
// this lays them out.

const props = defineProps<{
  month: Date
  clinicId: string
  clinicHours: BusinessHours | null | undefined
  practitioners: { id: string; full_name: string; business_hours: BusinessHours | null }[]
}>()
const emit = defineEmits<{ openDay: [day: Date] }>()

const t = useT()
const { days, totals, inMonth, loading, failed, load } = useMonthOccupancy(props)

const isToday = (d: Date) => d.toDateString() === new Date().toDateString()
const weekdays = computed(() => [t('Mon', 'Lun'), t('Tue', 'Mar'), t('Wed', 'Mié'), t('Thu', 'Jue'), t('Fri', 'Vie'), t('Sat', 'Sáb'), t('Sun', 'Dom')])
const dayLabel = (d: Date) => d.toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'long', day: 'numeric', month: 'long' })
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto bg-surface-page px-3 pb-6 pt-3 lg:px-6" data-cy="calendar-month" :data-ready="loading ? undefined : 'true'">
    <div class="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-ink-muted" data-cy="calendar-month-totals">
      <span><strong class="font-semibold text-ink-900" data-cy="month-visits">{{ totals.visits }}</strong> {{ t('visits', 'citas') }}</span>
      <span v-if="totals.share !== null"><strong class="font-semibold text-ink-900" data-cy="month-share">{{ formatPercent(totals.share, 1) }}</strong> {{ t('booked', 'ocupado') }}</span>
      <span v-if="totals.free !== null"><strong class="font-semibold text-ink-900" data-cy="month-free">{{ hoursLabel(totals.free) }}</strong> {{ t('free', 'libres') }}</span>
      <span v-else class="text-ink-faint">{{ t('Set working hours in Settings › Team to see how full each day is.', 'Pon los horarios en Ajustes › Equipo para ver la ocupación de cada día.') }}</span>
    </div>

    <p v-if="failed" class="mt-3 rounded-card border border-danger-border bg-danger-bg px-4 py-3 text-[13px] text-danger-text">
      {{ t('The month could not be loaded.', 'No se ha podido cargar el mes.') }}
      <UiBtn variant="link" tone="inherit" class="ml-2" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
    </p>

    <div class="mt-3 grid grid-cols-7 gap-px overflow-hidden rounded-card border border-line bg-line">
      <div v-for="w in weekdays" :key="w" class="bg-surface-subtle px-2 py-1.5 text-[11px] font-medium uppercase tracking-[.04em] text-ink-muted">{{ w }}</div>
      <button
        v-for="d in days"
        :key="d.day.toDateString()"
        type="button"
        class="flex min-h-[84px] flex-col gap-1 bg-surface px-2 py-1.5 text-left outline-none hover:bg-surface-subtle focus-visible:shadow-focus lg:min-h-[104px]"
        :class="inMonth(d.day) ? '' : 'opacity-45'"
        :aria-label="`${dayLabel(d.day)}: ${d.visits} ${t('visits', 'citas')}${d.share !== null ? `, ${formatPercent(d.share, 1)} ${t('booked', 'ocupado')}` : ''}${d.freeMin !== null ? `, ${hoursLabel(d.freeMin)} ${t('free', 'libres')}` : ''}`"
        data-cy="month-day"
        :data-day="d.day.getDate()"
        :data-in-month="inMonth(d.day) || undefined"
        @click="emit('openDay', d.day)"
      >
        <span class="flex items-center justify-between">
          <span class="flex h-6 w-6 items-center justify-center rounded-full text-[12.5px] font-normal" :class="isToday(d.day) ? 'bg-brand text-brand-on' : 'text-ink-900'">{{ d.day.getDate() }}</span>
          <span v-if="d.visits" class="text-[11.5px] text-ink-muted">{{ d.visits }}</span>
        </span>
        <template v-if="loading">
          <UiSkeleton class="h-1.5 w-full rounded-full" />
        </template>
        <template v-else-if="d.capacityMin === 0">
          <span class="text-[11.5px] text-ink-faint">{{ t('Closed', 'Cerrado') }}</span>
        </template>
        <template v-else>
          <span v-if="d.share !== null" class="h-1.5 w-full overflow-hidden rounded-full bg-chip-bg" aria-hidden="true">
            <span class="block h-full rounded-full" :class="tone(d)" :style="{ width: `${Math.max(d.share * 100, d.bookedMin ? 4 : 0)}%` }" />
          </span>
          <span v-if="d.share !== null" class="text-[11.5px] font-normal text-ink-700" data-cy="month-day-share">{{ formatPercent(d.share, 1) }}</span>
          <span v-if="d.freeMin !== null && d.freeMin > 0" class="text-[11.5px] text-ink-muted" data-cy="month-day-free">{{ hoursLabel(d.freeMin) }} {{ t('free', 'libres') }}</span>
          <span v-else-if="d.freeMin === 0" class="text-[11.5px] font-normal text-danger-text">{{ t('Full', 'Lleno') }}</span>
          <span v-else-if="d.capacityMin === null && d.bookedMin" class="text-[11.5px] text-ink-muted">{{ hoursLabel(d.bookedMin) }} {{ t('booked', 'reservado') }}</span>
        </template>
      </button>
    </div>
  </div>
</template>
