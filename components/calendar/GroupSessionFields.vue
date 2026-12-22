<script setup lang="ts">
// What "Nueva cita" asks when the type chosen is a group session: the places
// it has and for how many weeks -- or, when that session is already on at the
// time chosen, how many places are left in it, because then there is nothing
// to create, only somebody to add. Logic: composables/useGroupSessionBooking.ts.
import type { ExistingGroupSession } from '~/composables/useGroupSessionBooking'

const props = defineProps<{ existing: ExistingGroupSession | null; left: number; startsAt: Date; weekCount: number }>()
const places = defineModel<number | ''>('places', { required: true })
const weeks = defineModel<number | ''>('weeks', { required: true })
const t = useT()
const { formatShortDate } = useDates()

const lastDate = computed(() => {
  const d = new Date(props.startsAt)
  d.setDate(d.getDate() + (props.weekCount - 1) * 7)
  return d
})
const field = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[13.5px] text-ink-700'
</script>

<template>
  <div v-if="existing" class="mt-3 rounded-ctl border px-3 py-2.5 text-[13px]" :class="left ? 'border-brand-tintBorder bg-brand-tint text-ink-700' : 'border-warning-border bg-warning-bg text-ink-700'" data-cy="create-session-existing" :data-left="left">
    <strong class="font-semibold text-ink-900">{{ t('This session is already on at that time', 'Esta sesión ya está puesta a esa hora') }}</strong>
    <template v-if="left">{{ t(`: ${existing.taken} of ${existing.capacity} places taken. The patient takes one more.`, `: ${existing.taken} de ${existing.capacity} plazas ocupadas. El paciente ocupa una más.`) }}</template>
    <template v-else>{{ t(', and it is full. Open it on the calendar to add somebody to its waitlist.', ', y está completa. Ábrela en el calendario para apuntar a alguien en su lista de espera.') }}</template>
  </div>
  <div v-else class="mt-2 grid grid-cols-2 gap-2">
    <label class="flex flex-col gap-1 text-[12px] font-normal text-ink-600">{{ t('Places', 'Plazas') }}<input v-model.number="places" type="number" min="1" max="200" required :class="field" data-cy="create-places" /></label>
    <label class="flex flex-col gap-1 text-[12px] font-normal text-ink-600">{{ t('Weeks (same day and time)', 'Semanas (mismo día y hora)') }}<input v-model.number="weeks" type="number" min="1" max="52" required :class="field" data-cy="create-weeks" /></label>
    <p v-if="weekCount > 1 && !Number.isNaN(lastDate.getTime())" class="col-span-2 text-[12.5px] text-ink-muted">
      {{ t(`${weekCount} sessions, every week until ${formatShortDate(lastDate)}.`, `${weekCount} sesiones, cada semana hasta el ${formatShortDate(lastDate)}.`) }}
    </p>
  </div>
</template>
