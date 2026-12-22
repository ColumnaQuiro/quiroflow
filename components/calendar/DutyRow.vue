<script setup lang="ts">
// One place of the «De turno» column, taken: a hairline row with the type's
// colour down its edge, the name, the type, and at the right where the visit
// is -- «Ha llegado», «En camilla», «Atendida · Tom» (design canvas
// WKR1feYffPRc38wdWyRzSv, option 2A). The visit keeps its place when somebody
// attends it: only the words at the end change.
//
// The flags are the calendar block's own (AppointmentBlock), and obey the same
// "Qué se ve en la cita" switches.
import type { BlockView } from '~/components/calendar/AppointmentBlock.vue'

const props = defineProps<{
  view: BlockView
  /** Who the patient asked for, or who attended them: first name. */
  practitioner: string | null
  privacy?: boolean
  dim?: boolean
  selected?: boolean
}>()
const t = useT()
const { stageLabel } = useStageLabels()

const gone = computed(() => props.view.deleted || props.view.stage === 'cancelled')
const state = computed(() => {
  const v = props.view
  const by = props.practitioner ? ` · ${props.practitioner}` : ''
  if (v.deleted) return t('Deleted', 'Eliminada')
  if (v.stage === 'completed') return `${t('Seen', 'Atendida')}${by}`
  if (v.stage === 'withp') return `${t('On the table', 'En camilla')}${by}`
  if (v.stage === 'arrived' || v.stage === 'checkout') return t('Has arrived', 'Ha llegado')
  if (v.stage === 'noshow' || v.stage === 'cancelled') return stageLabel(v.stage)
  // Not here yet: only who they asked for, when they did.
  return props.practitioner ? t(`With ${props.practitioner}`, `Con ${props.practitioner}`) : ''
})
const owes = computed(() => props.view.owesCents > 0 && !props.view.hide?.owes)
const pending = computed(() => (props.view.stage === 'pending' || props.view.stage === 'online') && !props.view.hide?.pending)
const resched = computed(() => props.view.stage === 'resched' && !props.view.hide?.resched)
</script>

<template>
  <div
    class="flex h-full w-full items-center gap-2 overflow-hidden rounded-tile border border-line bg-surface pl-[7px] pr-2.5 text-[12.5px]"
    :class="[dim ? 'opacity-[.28]' : gone ? 'opacity-60' : '', selected ? 'ring-1 ring-brand ring-offset-1' : '']"
    :style="{ borderLeft: `3px solid ${view.typeColor || 'rgb(var(--color-brand))'}` }"
    :data-stage="view.stage"
    data-cy="duty-row"
  >
    <span class="min-w-0 truncate font-medium" :class="[view.processed || gone ? 'text-ink-muted' : 'text-ink-900', gone ? 'line-through' : '', privacy ? 'select-none blur-sm' : '']" data-cy="appt-block-name">{{ view.name }}</span>
    <span class="flex shrink-0 items-center gap-1 text-ink-600">
      <CalendarFlagIcon v-if="view.redFlags && !view.hide?.redFlag" kind="redFlag" :size="12" :label="t('Red flags on the record', 'Bandera roja en la ficha')" />
      <CalendarFlagIcon v-if="owes" kind="owes" :size="12" :label="t(`Owes ${formatMoney(view.owesCents)}`, `Debe ${formatMoney(view.owesCents)}`)" />
      <CalendarFlagIcon v-if="view.pendingForms > 0" kind="forms" :size="12" :label="pendingFormsLabel(view.pendingForms, t)" />
      <CalendarFlagIcon v-if="view.noNext" kind="noNext" :size="12" :label="t('No next visit booked', 'Sin próxima cita reservada')" />
      <CalendarFlagIcon v-if="view.birthday" kind="birthday" :size="12" :label="t('Birthday today', 'Cumpleaños hoy')" />
      <CalendarFlagIcon v-if="view.hasNote" kind="note" :size="12" :label="t('Appointment note', 'Nota de la cita')" />
      <CalendarFlagIcon v-if="pending" kind="pending" :size="12" :label="stageLabel(view.stage)" />
      <CalendarFlagIcon v-if="resched" kind="resched" :size="12" :label="stageLabel(view.stage)" />
    </span>
    <span class="min-w-0 truncate text-[11.5px] text-ink-muted">{{ view.typeName }}</span>
    <span class="grow" />
    <span v-if="state" class="shrink-0 text-[11.5px] text-ink-muted" data-cy="duty-row-state">{{ state }}</span>
  </div>
</template>
