<script setup lang="ts">
import { CALENDAR_FLOW_STEPS, type CalendarFlowStep } from '../../composables/useCalendarClinicSettings'

// The gear's "De la clínica": what the whole clinic shares about how a visit
// runs and how the day is closed. Owners, or whoever has the permission of the
// Settings page each part belongs to -- the database's guard
// (accounts_guard_settings) refuses the write otherwise, whatever this shows.

const emit = defineEmits<{ close: [] }>()
const t = useT()
const store = useAccountStore()
const { can } = usePermission()

const accountId = computed(() => store.accountId)
const { settings, loaded, ensure, save } = useCalendarClinicSettings(accountId)
onMounted(() => void ensure(true))

const canSteps = computed(() => can('settings_access') && can('clinic_config'))
const canCash = computed(() => can('settings_access') && can('billing_config'))

const steps = computed<{ key: CalendarFlowStep; label: string }[]>(() => [
  { key: 'arrived', label: t('Arrival (check-in)', 'Llegada (check-in)') },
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
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center md:p-6" data-cy="calendar-clinic-settings" @click.self="emit('close')" @keydown.esc="emit('close')">
    <section role="dialog" aria-modal="true" :aria-label="t('Calendar · clinic settings', 'Calendario · ajustes de la clínica')" class="flex max-h-[calc(100vh-24px)] w-full flex-col overflow-hidden rounded-t-[18px] bg-surface shadow-popover md:max-w-[520px] md:rounded-card">
      <header class="flex items-start gap-3 border-b border-line px-5 py-4">
        <div class="min-w-0 flex-1">
          <h2 class="text-[17px] font-[650] text-ink-900">{{ t('Clinic settings', 'De la clínica') }}</h2>
          <p class="mt-0.5 text-[12.5px] text-ink-muted">{{ t('These change the calendar for everyone in the clinic.', 'Esto cambia el calendario para toda la clínica.') }}</p>
        </div>
        <button type="button" class="flex h-9 w-9 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle" :aria-label="t('Close', 'Cerrar')" @click="emit('close')">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </header>

      <div class="flex flex-col gap-5 overflow-y-auto px-5 py-4 text-[13px]" :aria-busy="!loaded">
        <section>
          <h3 class="text-[11px] font-[640] uppercase tracking-[.07em] text-ink-muted">{{ t('Steps of a visit', 'Pasos de la visita') }}</h3>
          <p class="mt-1 text-[12.5px] leading-snug text-ink-muted">{{ t('Which ones your clinic marks. Charging is always there, and charging a visit marks that the patient came.', 'Cuáles marca tu clínica. Cobrar está siempre, y cobrar una visita ya marca que el paciente vino.') }}</p>
          <div class="mt-2.5 flex flex-wrap gap-2">
            <button
              v-for="s in steps"
              :key="s.key"
              type="button"
              :aria-pressed="settings.flowSteps.includes(s.key)"
              :disabled="!canSteps || saving"
              class="flex h-9 items-center gap-1.5 rounded-pill border px-3 font-semibold disabled:opacity-60 touch:h-11"
              :class="settings.flowSteps.includes(s.key) ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-600'"
              :data-cy="`clinic-step-${s.key}`"
              @click="toggleStep(s.key)"
            >
              <svg v-if="settings.flowSteps.includes(s.key)" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
              {{ s.label }}
            </button>
          </div>
          <p v-if="!canSteps" class="mt-2 text-[12px] text-ink-faint">{{ t('Only owners or whoever can change the clinic settings.', 'Solo dueños o quien pueda cambiar los ajustes de la clínica.') }}</p>
        </section>

        <section>
          <h3 class="text-[11px] font-[640] uppercase tracking-[.07em] text-ink-muted">{{ t('Closing the cash', 'Cierre de caja') }}</h3>
          <button
            type="button"
            role="switch"
            :aria-checked="settings.requiresProcessed"
            :disabled="!canCash || saving"
            class="mt-1.5 flex min-h-10 w-full items-center justify-between gap-3 text-left text-ink-700 disabled:opacity-60"
            data-cy="clinic-cash-requires-processed"
            @click="apply({ requiresProcessed: !settings.requiresProcessed })"
          >
            {{ t('Do not close with visits left unprocessed', 'No dejar cerrar con visitas sin procesar') }}
            <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="settings.requiresProcessed ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
              <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="settings.requiresProcessed ? 'translate-x-[14px]' : 'translate-x-0.5'" />
            </span>
          </button>
          <button
            type="button"
            role="switch"
            :aria-checked="settings.countCash"
            :disabled="!canCash || saving"
            class="flex min-h-10 w-full items-center justify-between gap-3 text-left text-ink-700 disabled:opacity-60"
            data-cy="clinic-cash-count"
            @click="apply({ countCash: !settings.countCash })"
          >
            {{ t('Count the cash when closing', 'Cuadrar el efectivo al cerrar') }}
            <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="settings.countCash ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
              <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="settings.countCash ? 'translate-x-[14px]' : 'translate-x-0.5'" />
            </span>
          </button>
          <p class="text-[12.5px] leading-snug text-ink-muted">{{ t('Whoever closes counts the cash taken today -- not the change already in the drawer -- and is told what is missing or over.', 'Quien cierra cuenta el efectivo que ha entrado hoy (no el cambio que ya había en el cajón) y se le dice si falta o sobra.') }}</p>
          <p v-if="!canCash" class="mt-2 text-[12px] text-ink-faint">{{ t('Only owners or whoever can change the payment settings.', 'Solo dueños o quien pueda cambiar los ajustes de cobros.') }}</p>
        </section>

        <p v-if="error" role="alert" class="rounded-ctl bg-danger-bg px-3 py-2 text-[13px] text-danger-text">{{ error }}</p>
      </div>

      <footer class="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
        <span class="mr-auto text-[12px] text-ink-faint">{{ saving ? t('Saving…', 'Guardando…') : t('Saved as you go', 'Se guarda solo') }}</span>
        <button type="button" class="flex h-10 items-center rounded-ctl bg-brand px-4 text-[14px] font-bold text-brand-on hover:bg-brand-hover" @click="emit('close')">{{ t('Done', 'Hecho') }}</button>
      </footer>
    </section>
  </div>
</template>
