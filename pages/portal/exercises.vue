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
  <div>
    <PatientPageHead
      :title="t('Exercises', 'Ejercicios')"
      :lead="t('What your clinic asked you to do at home. Tick each one off the days you do it.', 'Lo que tu clínica te ha pedido hacer en casa. Márcalos los días que los hagas.')"
    />
    <PatientExercises v-if="patientId" :patient-id="patientId" />
    <PatientLearnLibrary class="mt-8" :link-to="(id) => `/portal/learn/${id}`" />
  </div>
</template>
