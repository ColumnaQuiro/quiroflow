<script setup lang="ts">
// The patient's progress on the web: the same view as the app's Progreso tab
// (components/patient/PostureProgress.vue).
definePageMeta({ layout: 'portal' })

const t = useT()
// Posture the clinic does not show (Settings › App de pacientes, or switched
// off under Settings › Clinic type): back to the home page.
const { features, loaded } = usePatientAppExtras()
watchEffect(() => {
  if (loaded.value && !features.value.posture) void navigateTo('/portal', { replace: true })
})
</script>

<template>
  <div>
    <PatientPageHead
      :title="t('Your progress', 'Tu progreso')"
      :lead="t('Your posture, assessment by assessment, as your clinic shares it with you.', 'Tu postura, valoración a valoración, tal y como te la comparte tu clínica.')"
    />
    <PatientPostureProgress />
  </div>
</template>
