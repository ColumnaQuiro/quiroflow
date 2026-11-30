<script setup lang="ts">
// The agenda's gear: the app's half of the web calendar's settings.
//
// "Tu vista" -- how big a visit is drawn -- is this phone's own (utils/
// calendarView, the same key the web uses in a browser). "De la clínica" is
// shared with the web and with everyone in the clinic: which steps a visit
// goes through and how the cash is closed. It is shown to everyone and only
// changeable with the permission of the Settings page it belongs to; the
// database's guard refuses the write otherwise.
import { CALENDAR_FLOW_STEPS, type CalendarFlowStep } from '../../composables/useCalendarClinicSettings'
import type { CalendarSize } from '../../utils/calendarView'

const props = defineProps<{ size: CalendarSize; accountId: string | null; canSteps: boolean; canCash: boolean }>()
const emit = defineEmits<{ 'update:size': [size: CalendarSize]; close: [] }>()
const t = useT()

const { settings, ensure, save } = useCalendarClinicSettings(computed(() => props.accountId))
onMounted(() => void ensure(true))

const sizes = computed<{ key: CalendarSize; label: string; note: string }[]>(() => [
  { key: 'compact', label: t('Compact', 'Compacta'), note: t('The name, with the flags as coloured stripes. Most of the day fits.', 'El nombre, con los avisos como rayas de color. Cabe casi todo el día.') },
  { key: 'normal', label: t('Normal', 'Normal'), note: t('Name and stage, with the time.', 'Nombre y estado, con la hora.') },
  { key: 'wide', label: t('Large', 'Amplia'), note: t('Taller: more of each visit shows, less of the day.', 'Más alta: se ve más de cada cita y menos del día.') },
])
const steps = computed<{ key: CalendarFlowStep; label: string }[]>(() => [
  { key: 'arrived', label: t('Arrival', 'Llegada') },
  { key: 'withp', label: t('In session', 'En consulta') },
  { key: 'checkout', label: t('To checkout', 'Pasa a cobro') },
])

const saving = ref(false)
const error = ref('')
async function apply(patch: Parameters<typeof save>[0]) {
  if (saving.value) return
  saving.value = true
  error.value = ''
  const err = await save(patch)
  saving.value = false
  if (err) error.value = t(`Not saved: ${err}`, `No se ha guardado: ${err}`)
}
function toggleStep(step: CalendarFlowStep) {
  const on = settings.value.flowSteps.includes(step)
  void apply({ flowSteps: CALENDAR_FLOW_STEPS.filter((s) => (s === step ? !on : settings.value.flowSteps.includes(s))) })
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="agenda-settings-sheet" @click.self="emit('close')">
    <div
      v-sheet-drag="() => emit('close')"
      class="flex max-h-[92%] w-full flex-col gap-3 overflow-y-auto rounded-t-[22px] bg-surface px-4 pt-2.5 shadow-popover md:max-w-[440px] md:rounded-[18px] md:pt-5"
      style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Calendar settings', 'Ajustes del calendario')"
    >
      <div class="mx-auto mb-0.5 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <div class="flex items-center gap-2">
        <p class="flex-1 text-[17px] font-semibold text-ink-900">{{ t('Calendar settings', 'Ajustes del calendario') }}</p>
        <button type="button" class="h-10 rounded-full bg-brand px-4 text-[14px] font-semibold text-brand-on" @click="emit('close')">{{ t('Done', 'Hecho') }}</button>
      </div>

      <p class="text-[11px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Visit size · this phone', 'Tamaño de las citas · este móvil') }}</p>
      <div role="group" :aria-label="t('Visit size', 'Tamaño de las citas')" class="grid grid-cols-3 gap-1 rounded-full bg-chip-bg p-[3px]">
        <button
          v-for="s in sizes"
          :key="s.key"
          type="button"
          class="h-10 rounded-full text-[14px] font-semibold"
          :class="size === s.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted'"
          :aria-pressed="size === s.key"
          :data-cy="`agenda-size-${s.key}`"
          @click="emit('update:size', s.key)"
        >
          {{ s.label }}
        </button>
      </div>
      <p class="-mt-1 text-[12.5px] leading-snug text-ink-muted">{{ sizes.find((s) => s.key === size)?.note }}</p>

      <div class="mt-1 rounded-card bg-surface-subtle px-3.5 py-3">
        <p class="text-[13px] font-semibold text-ink-900">{{ t('Clinic settings', 'De la clínica') }}</p>
        <p class="text-[12px] text-ink-muted">{{ t('These change the calendar for everyone in the clinic.', 'Esto cambia el calendario para toda la clínica.') }}</p>

        <p class="mt-3 text-[11px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Steps of a visit', 'Pasos de la visita') }}</p>
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          <button
            v-for="s in steps"
            :key="s.key"
            type="button"
            :aria-pressed="settings.flowSteps.includes(s.key)"
            :disabled="!canSteps || saving"
            class="h-10 rounded-full border px-3.5 text-[13.5px] font-semibold disabled:opacity-60"
            :class="settings.flowSteps.includes(s.key) ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-600'"
            :data-cy="`agenda-step-${s.key}`"
            @click="toggleStep(s.key)"
          >
            {{ s.label }}
          </button>
        </div>
        <p class="mt-1.5 text-[12px] leading-snug text-ink-muted">{{ t('Charging is always there, and charging a visit marks that the patient came.', 'Cobrar está siempre, y cobrar una visita ya marca que el paciente vino.') }}</p>

        <p class="mt-3 text-[11px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Closing the cash', 'Cierre de caja') }}</p>
        <button type="button" role="switch" :aria-checked="settings.requiresProcessed" :disabled="!canCash || saving" class="mt-1 flex min-h-11 w-full items-center justify-between gap-3 text-left text-[14px] text-ink-700 disabled:opacity-60" data-cy="agenda-cash-requires-processed" @click="apply({ requiresProcessed: !settings.requiresProcessed })">
          {{ t('Do not close with visits left unprocessed', 'No dejar cerrar con visitas sin procesar') }}
          <span class="relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors" :class="settings.requiresProcessed ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true"><span class="inline-block h-5 w-5 transform rounded-full bg-white transition-transform" :class="settings.requiresProcessed ? 'translate-x-[18px]' : 'translate-x-0.5'" /></span>
        </button>
        <button type="button" role="switch" :aria-checked="settings.countCash" :disabled="!canCash || saving" class="flex min-h-11 w-full items-center justify-between gap-3 text-left text-[14px] text-ink-700 disabled:opacity-60" data-cy="agenda-cash-count" @click="apply({ countCash: !settings.countCash })">
          {{ t('Count the cash when closing', 'Cuadrar el efectivo al cerrar') }}
          <span class="relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors" :class="settings.countCash ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true"><span class="inline-block h-5 w-5 transform rounded-full bg-white transition-transform" :class="settings.countCash ? 'translate-x-[18px]' : 'translate-x-0.5'" /></span>
        </button>
        <p v-if="!canSteps && !canCash" class="mt-1.5 text-[12px] text-ink-faint">{{ t('Only owners or whoever can change the clinic settings.', 'Solo dueños o quien pueda cambiar los ajustes de la clínica.') }}</p>
      </div>
      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    </div>
  </div>
</template>
