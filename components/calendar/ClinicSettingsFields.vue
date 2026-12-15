<script setup lang="ts">
import { CALENDAR_FLOW_STEPS, type CalendarFlowStep } from '../../composables/useCalendarClinicSettings'

// The calendar's "De la clínica": which optional steps the front desk marks.
// The arrival (on by default, as in PracticeHub: pending -> arrived ->
// processed) and "En consulta", which also gives Informes › Flujo de
// pacientes its waits and session times. Charging is always there and is
// what says the patient came. Drawn inside the calendar's settings
// (CalendarSettingsPanel), which gives it its heading. The cash close options
// that used to sit here live in the "Cerrar caja" dialog itself
// (CashShiftModal › Opciones).
//
// Owners, or whoever has the permission of the Settings page it belongs to --
// the database's guard (accounts_guard_settings) refuses the write otherwise,
// whatever this shows.

const emit = defineEmits<{ saving: [busy: boolean] }>()
const t = useT()
const store = useAccountStore()
const { can } = usePermission()

const accountId = computed(() => store.accountId)
const { settings, loaded, ensure, save } = useCalendarClinicSettings(accountId)
onMounted(() => void ensure(true))

const canSteps = computed(() => can('settings_access') && can('clinic_config'))

const switches = computed<{ key: CalendarFlowStep; label: string; info?: string }[]>(() => [
  { key: 'arrived', label: t('Mark arrival', 'Marcar la llegada') },
  { key: 'withp', label: t('Mark "In session"', 'Marcar «En consulta»'), info: t('"In session" also gives Reports › Patient flow its waits and session times.', '«En consulta» da además las esperas y la duración de la consulta en Informes › Flujo de pacientes.') },
])

const saving = ref(false)
watch(saving, (v) => emit('saving', v))
const error = ref('')
async function toggle(step: CalendarFlowStep) {
  if (saving.value || !canSteps.value) return
  saving.value = true
  error.value = ''
  const on = settings.value.flowSteps.includes(step)
  const err = await save({ flowSteps: CALENDAR_FLOW_STEPS.filter((s) => (s === step ? !on : settings.value.flowSteps.includes(s))) })
  saving.value = false
  if (err) error.value = t(`Not saved: ${err}`, `No se ha guardado: ${err}`)
}
</script>

<template>
  <div class="text-[13px]" :aria-busy="!loaded">
    <!-- The name is the switch's label; «En consulta» says what else it gives in its «i». -->
    <div v-for="sw in switches" :key="sw.key" class="flex min-h-9 items-center gap-1 touch:min-h-11" :class="!canSteps || saving ? 'opacity-60' : ''">
      <label :for="`clinic-step-${sw.key}`" class="text-ink-700" :class="canSteps ? 'cursor-pointer' : ''">{{ sw.label }}</label>
      <SettingsInfoTip v-if="sw.info" :text="sw.info" />
      <span class="flex-1" />
      <button
        :id="`clinic-step-${sw.key}`"
        type="button"
        role="switch"
        :aria-checked="settings.flowSteps.includes(sw.key)"
        :aria-description="sw.info || undefined"
        :disabled="!canSteps || saving"
        :title="canSteps ? undefined : t('Only owners or whoever can change the clinic settings.', 'Solo dueños o quien pueda cambiar los ajustes de la clínica.')"
        class="flex h-9 shrink-0 items-center pl-3 touch:h-11"
        :data-cy="`clinic-step-${sw.key}`"
        @click="toggle(sw.key)"
      >
        <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="settings.flowSteps.includes(sw.key) ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
          <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="settings.flowSteps.includes(sw.key) ? 'translate-x-[14px]' : 'translate-x-0.5'" />
        </span>
      </button>
    </div>
    <p v-if="error" role="alert" class="mt-2 rounded-ctl bg-danger-bg px-3 py-2 text-[13px] text-danger-text">{{ error }}</p>
  </div>
</template>
