<script setup lang="ts">
// «Paciente propio» on a form that creates a patient: one line with a switch
// and, once on, whose the patient is. The parent saves it after the patient
// exists. Nothing at all where the clinic does not work with collaborators.
const props = defineProps<{ defaultPractitionerId?: string | null }>()
/** Whose the patient is, or null for the clinic's. */
const owner = defineModel<string | null>({ required: true })

const t = useT()
const store = useAccountStore()
const { practitioners, ensureLoaded } = useTeamDirectory()
const id = useId()
onMounted(() => {
  if (store.collaborators.enabled) ensureLoaded().catch(() => {})
})
const first = () => {
  const wanted = [props.defaultPractitionerId, store.teamMember?.id].find((x) => x && practitioners.value.some((p) => p.id === x))
  return wanted ?? practitioners.value[0]?.id ?? null
}
</script>

<template>
  <div v-if="store.collaborators.enabled && practitioners.length" class="flex flex-col gap-2" data-cy="own-patient-field">
    <div class="flex min-h-[36px] items-center justify-between gap-3">
      <span :id="`${id}-label`" class="flex items-center gap-1 text-[13.5px] text-ink-700">{{ t('Own patient', 'Paciente propio') }}<UiInfoTip :text="t('Brought by the practitioner, not the clinic. An owner has to approve it; until then they count as the clinic’s.', 'Lo trae el profesional, no el centro. El titular tiene que aprobarlo; hasta entonces cuenta como del centro.')" /></span>
      <UiSwitch :model-value="owner !== null" tone="ink" :aria-labelledby="`${id}-label`" data-cy="own-patient-switch" @update:model-value="(on) => (owner = on ? first() : null)" />
    </div>
    <UiSelect v-if="owner !== null" v-model="owner" class="w-full" :aria-label="t('Whose patient', 'De quién es')" data-cy="own-patient-who">
      <option v-for="p in practitioners" :key="p.id" :value="p.id">{{ p.full_name }}</option>
    </UiSelect>
  </div>
</template>
