<script setup lang="ts">
// The calendar's "De la clínica": whether the front desk marks the arrival.
// It is the one optional step a visit has, as in PracticeHub (pending ->
// arrived -> processed); charging is always there and is what says the
// patient came. Drawn inside the calendar's settings (CalendarSettingsPanel),
// which gives it its heading. The cash close options that used to sit here
// live in the "Cerrar caja" dialog itself (CashShiftModal › Opciones).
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
const marksArrival = computed(() => settings.value.flowSteps.includes('arrived'))

const saving = ref(false)
watch(saving, (v) => emit('saving', v))
const error = ref('')
async function toggleArrival() {
  if (saving.value || !canSteps.value) return
  saving.value = true
  error.value = ''
  const err = await save({ flowSteps: marksArrival.value ? [] : ['arrived'] })
  saving.value = false
  if (err) error.value = t(`Not saved: ${err}`, `No se ha guardado: ${err}`)
}
</script>

<template>
  <div class="text-[13px]" :aria-busy="!loaded">
    <button
      type="button"
      role="switch"
      :aria-checked="marksArrival"
      :disabled="!canSteps || saving"
      :title="canSteps ? undefined : t('Only owners or whoever can change the clinic settings.', 'Solo dueños o quien pueda cambiar los ajustes de la clínica.')"
      class="flex min-h-9 w-full items-center justify-between gap-3 text-left text-ink-700 disabled:opacity-60 touch:min-h-11"
      data-cy="clinic-step-arrived"
      @click="toggleArrival"
    >
      {{ t('Mark arrival', 'Marcar la llegada') }}
      <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="marksArrival ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
        <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="marksArrival ? 'translate-x-[14px]' : 'translate-x-0.5'" />
      </span>
    </button>
    <p v-if="error" role="alert" class="mt-2 rounded-ctl bg-danger-bg px-3 py-2 text-[13px] text-danger-text">{{ error }}</p>
  </div>
</template>
