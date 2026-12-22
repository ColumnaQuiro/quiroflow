<script setup lang="ts">
import type { Database } from '~/types/database.types'

// Ajustes › Clínicas › (sede) › Horario y calendario: «Sala abierta».
// The switch is the location's; which types go «de turno» is each type's own
// (Ajustes › Tipos de cita › Con quién). Switched on with no type chosen yet it
// would change nothing anywhere, so the first time asks for them, with the
// repeat visits ticked and the ones that need one person left out.
const props = defineProps<{ modelValue: boolean; save: (update: { open_room: boolean }) => Promise<boolean> }>()
const emit = defineEmits<{ 'update:modelValue': [on: boolean] }>()

const supabase = useSupabaseClient<Database>()
const t = useT()
const { showToast } = useToast()

interface DutyType { id: string; name: string; stage: string | null; on_duty: boolean }
// A type nobody gave a stage goes by its name.
const goesOnDuty = (x: { name: string; stage: string | null }) =>
  x.stage ? x.stage === 'adjustment' || x.stage === 'revision' : /^(ajuste|adjust|revisi[oó]n|review)/i.test(x.name.trim())
const dutyTypes = ref<DutyType[]>([])
const dutyPicked = ref<string[]>([])
const dutyDialog = ref(false)
const dutyBusy = ref(false)
async function setOpenRoom(on: boolean) {
  if (dutyBusy.value) return
  if (!on) {
    await set(false)
    return
  }
  dutyBusy.value = true
  const { data, error } = await supabase.from('appointment_types').select('id, name, stage, on_duty, class_capacity, sort_order').is('archived_at', null)
  dutyBusy.value = false
  if (error) {
    showToast(error.message, 'error', 8000)
    return
  }
  const types = orderTypes((data ?? []).filter((x) => x.class_capacity == null))
  if (types.length === 0 || types.some((x) => x.on_duty)) {
    await set(true)
    return
  }
  dutyTypes.value = types
  dutyPicked.value = types.filter(goesOnDuty).map((x) => x.id)
  dutyDialog.value = true
}
async function confirmOpenRoom() {
  dutyBusy.value = true
  if (dutyPicked.value.length) {
    const { data, error } = await supabase.from('appointment_types').update({ on_duty: true }).in('id', dutyPicked.value).select('id')
    if (error || data?.length !== dutyPicked.value.length) {
      dutyBusy.value = false
      showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error', 8000)
      return
    }
    invalidateAppointmentTypeDirectory()
  }
  await set(true)
  dutyBusy.value = false
  dutyDialog.value = false
}
async function set(on: boolean) {
  if (!(await props.save({ open_room: on }))) return
  invalidateOnDuty()
  emit('update:modelValue', on)
}
</script>

<template>
  <div>
    <SettingsSwitchRow :model-value="modelValue" tone="ink" :divided="false" :disabled="dutyBusy" data-cy="clinic-open-room" :title="t('Open room', 'Sala abierta')" @update:model-value="setOpenRoom">
      {{ t('The patient books a time at the location, not with a person, and whoever is on duty sees them. How many fit at each time comes from the team’s hours and each type’s patients at a time.', 'El paciente reserva una hora en la sede, no con una persona, y le atiende quien esté de turno. Cuántos caben a cada hora sale de los horarios del equipo y de los pacientes a la vez de cada tipo.') }}
      <NuxtLink v-if="modelValue" to="/settings/appointment-types" class="mt-1 block w-fit text-ink-900 underline decoration-line-control underline-offset-[3px]" data-cy="clinic-open-room-types">{{ t('Choose which appointment types are on duty', 'Elegir qué tipos de cita van de turno') }}</NuxtLink>
    </SettingsSwitchRow>

    <UiConfirmDialog
      v-if="dutyDialog"
      :title="t('Which types are seen by whoever is on duty?', '¿Qué tipos de cita van de turno?')"
      :confirm-label="t('Switch on open room', 'Encender Sala abierta')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="dutyBusy"
      :disabled="dutyPicked.length === 0"
      @confirm="confirmOpenRoom"
      @cancel="dutyDialog = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('The rest stay with one practitioner, as today. You can change it later in each type.', 'El resto sigue con un profesional concreto, como hoy. Lo puedes cambiar después en cada tipo.') }}</p>
      <div class="flex flex-col">
        <label v-for="type in dutyTypes" :key="type.id" class="flex min-h-[44px] cursor-pointer items-center gap-3 border-t border-line-row text-[14.5px] text-ink-900 first:border-t-0">
          <input v-model="dutyPicked" type="checkbox" :value="type.id" data-cy="open-room-type" class="h-[18px] w-[18px] shrink-0 accent-ink-900" />
          <span class="min-w-0 flex-1 truncate">{{ type.name }}</span>
        </label>
      </div>
    </UiConfirmDialog>
  </div>
</template>
