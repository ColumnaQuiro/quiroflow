<script setup lang="ts">
// The home exercises the clinic gave this patient (components/patient/Exercises.vue),
// and below them the clinic's "Hábitos y consejos" (components/patient/LearnLibrary.vue).
definePageMeta({ layout: 'portal' })

const t = useT()
const { patient } = usePortalPatient()
const patientId = computed(() => patient.value?.id ?? '')
// Home exercises the clinic does not show (Settings › App de pacientes, or
// switched off under Settings › Clinic type): back to the home page.
const { features, loaded } = usePatientAppExtras()
watchEffect(() => {
  if (loaded.value && !features.value.exercises) void navigateTo('/portal', { replace: true })
})
</script>

<template>
  <div class="mx-auto max-w-[640px]">
    <PatientPageHead
      :title="t('Exercises', 'Ejercicios')"
      :lead="t('Tick them off the days you do them.', 'Márcalos los días que los hagas.')"
    />
    <PatientExercises v-if="patientId" :patient-id="patientId" />
    <PatientLearnLibrary class="mt-8" :link-to="(id) => `/portal/learn/${id}`" />
  </div>
</template>
