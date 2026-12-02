<script setup lang="ts">
import { CALENDAR_FLOW_STEPS, type CalendarFlowStep } from '../../composables/useCalendarClinicSettings'

// The calendar's "De la clínica": what the whole clinic shares about how a
// visit runs and how the day is closed. Drawn as the third column of the
// calendar's settings (CalendarSettingsPanel). Owners, or whoever has the permission of the
// Settings page each part belongs to -- the database's guard
// (accounts_guard_settings) refuses the write otherwise, whatever this shows.

const emit = defineEmits<{ saving: [busy: boolean] }>()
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
watch(saving, (v) => emit('saving', v))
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
function toggleCash(key: 'requiresProcessed' | 'countCash') {
  void apply(key === 'countCash' ? { countCash: !settings.value.countCash } : { requiresProcessed: !settings.value.requiresProcessed })
}
const cashSwitches = computed<{ key: 'requiresProcessed' | 'countCash'; label: string; cy: string }[]>(() => [
  { key: 'requiresProcessed', label: t('Do not close with visits left unprocessed', 'No dejar cerrar con visitas sin procesar'), cy: 'clinic-cash-requires-processed' },
  { key: 'countCash', label: t('Count the cash when closing', 'Cuadrar el efectivo al cerrar'), cy: 'clinic-cash-count' },
])
</script>

<template>
  <div class="flex flex-col gap-5 text-[13px]" :aria-busy="!loaded">
    <section>
      <h3 class="text-[13.5px] font-semibold text-ink-900">{{ t('Steps of a visit', 'Pasos de la visita') }}</h3>
      <p class="mt-1 text-[12px] leading-snug text-ink-muted">{{ t('Switch on the ones your clinic marks. Charging is always there, and charging a visit counts as the patient having come even if nobody pressed "Arrived".', 'Enciende los que usa tu clínica. Cobrar está siempre disponible, y al cobrar la visita cuenta como que vino aunque nadie pulsara «Llegó».') }}</p>
      <div class="mt-2.5 flex flex-wrap gap-2">
        <button
          v-for="s in steps"
          :key="s.key"
          type="button"
          :aria-pressed="settings.flowSteps.includes(s.key)"
          :disabled="!canSteps || saving"
          class="flex h-8 items-center gap-1.5 rounded-pill border px-3 text-[12.5px] font-normal disabled:opacity-60 touch:h-11"
          :class="settings.flowSteps.includes(s.key) ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-600 hover:bg-surface-subtle'"
          :data-cy="`clinic-step-${s.key}`"
          @click="toggleStep(s.key)"
        >
          <svg v-if="settings.flowSteps.includes(s.key)" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
          {{ s.label }}
        </button>
      </div>
      <p v-if="!canSteps" class="mt-2 text-[12px] text-ink-faint">{{ t('Only owners or whoever can change the clinic settings.', 'Solo dueños o quien pueda cambiar los ajustes de la clínica.') }}</p>
    </section>

    <section class="border-t border-line-divider pt-4">
      <h3 class="text-[13.5px] font-semibold text-ink-900">{{ t('Closing the cash', 'Cierre de caja') }}</h3>
      <button
        v-for="sw in cashSwitches"
        :key="sw.key"
        type="button"
        role="switch"
        :aria-checked="settings[sw.key]"
        :disabled="!canCash || saving"
        class="flex min-h-9 w-full items-center justify-between gap-3 text-left text-ink-700 disabled:opacity-60 touch:min-h-11"
        :data-cy="sw.cy"
        @click="toggleCash(sw.key)"
      >
        {{ sw.label }}
        <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="settings[sw.key] ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
          <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="settings[sw.key] ? 'translate-x-[14px]' : 'translate-x-0.5'" />
        </span>
      </button>
      <p class="mt-0.5 text-[12px] leading-snug text-ink-muted">{{ t('Whoever closes counts the cash taken today and QuiroFlow says what is missing or over. Only today: the change already in the drawer is not counted. Card and Bizum are not counted by hand.', 'Al cerrar, quien cierra cuenta el efectivo que ha entrado hoy y QuiroFlow le dice si falta o sobra. Solo lo de hoy: el cambio que ya había en el cajón no se cuenta. Tarjeta y Bizum no se cuentan a mano.') }}</p>
      <p v-if="!canCash" class="mt-2 text-[12px] text-ink-faint">{{ t('Only owners or whoever can change the payment settings.', 'Solo dueños o quien pueda cambiar los ajustes de cobros.') }}</p>
    </section>

    <p v-if="error" role="alert" class="rounded-ctl bg-danger-bg px-3 py-2 text-[13px] text-danger-text">{{ error }}</p>
  </div>
</template>
