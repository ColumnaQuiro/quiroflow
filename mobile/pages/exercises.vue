<script setup lang="ts">
// The home exercises the clinic gave this patient in full -- how to do each,
// its video, the week of ticks (components/patient/Exercises.vue) -- opened
// from an exercise on Cuidarme, where they are ticked off day to day.
definePageMeta({ layout: 'patient' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

const t = useT()
const { patient } = useIdentity()
const patientId = computed(() => patient.value?.id ?? '')
const { features } = usePatientAppExtras()
</script>

<template>
  <PatientScreen :title="t('Exercises', 'Ejercicios')" :lead="t('Tick them off the days you do them.', 'Márcalos los días que los hagas.')" back="/care" :back-label="t('Self-care', 'Cuidarme')">
    <PatientExercises v-if="patientId" :patient-id="patientId" />
    <ExerciseReminderSetting v-if="patientId && features.exercise_reminder" class="border-b border-line-row" :patient-id="patientId" />
  </PatientScreen>
</template>
