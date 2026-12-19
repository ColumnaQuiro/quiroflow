<script setup lang="ts">
// The frame the password pages share (forgot / reset). They serve staff and
// patients alike, told apart by ?portal=1, so the header follows whichever
// side sent them: the clinic's name for a patient, QuiroFlow for staff.
const props = defineProps<{ portal: boolean }>()

// Quietly: a stored code that no longer resolves just leaves the generic
// "Patient portal" header.
const clinic = useClinicCode()
onMounted(async () => {
  if (!props.portal) return
  clinic.prefill()
  if (!clinic.code.value) return
  try {
    await clinic.resolve()
  } catch {
    /* generic header */
  }
})
</script>

<template>
  <AuthPage>
    <template v-if="portal" #brand>
      <AuthClinicBrand :name="clinic.clinicName.value || undefined" />
    </template>
    <template #aside>
      <AuthLangToggle />
    </template>

    <slot name="heading" />
    <slot name="form" />
  </AuthPage>
</template>
