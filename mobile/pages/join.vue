<script setup lang="ts">
// The app's patient door: the clinic code, once. Same shell and switch as
// the web sign-in (components/auth), so a patient sees the same thing on
// the phone as in the browser.
const t = useT()
const { pingAppOpen } = useAppOpenPing()
const clinic = useClinicCode()
const error = ref('')
const loading = ref(false)

async function onSubmit() {
  error.value = ''
  loading.value = true
  const slug = clinic.normalize(clinic.code.value)
  const { error: rpcError } = await pingAppOpen(slug)
  loading.value = false
  if (rpcError) {
    error.value = t('Clinic code not found — check with your clinic.', 'No se encuentra ese código de clínica: consúltalo con tu clínica.')
    return
  }
  clinic.remember(slug)
  // The clinic's own look, before the sign-in screen it leads to.
  await useClinicBrand().load(slug)
  await navigateTo('/login')
}

// Staff already know their login and resolve via team_members, not the
// email-match RPC this code exists to disambiguate -- there's nothing for
// them to "join". clinic_gate_seen (not clinic_slug) marks the gate as
// handled so mobile/middleware/clinic-code.global.ts stops redirecting
// here, while leaving clinic_slug unset so useIdentity.ts's optional slug
// stays undefined for this device, same as before this gate existed.
function skipAsTeamMember() {
  localStorage.setItem('clinic_gate_seen', '1')
  navigateTo('/login')
}
</script>

<template>
  <AuthPage embedded>
    <template #brand>
      <AuthClinicBrand :name="clinic.clinicName.value || undefined" />
    </template>

    <AuthDoorSwitch current="patient" buttons class="mb-8" @select="skipAsTeamMember" />
    <AuthTitle
      :sub="
        t(
          'Enter the code your clinic gave you. Then sign in, or create your account with the email your clinic has on file for you.',
          'Introduce el código que te dio tu clínica. Después entra, o crea tu cuenta con el correo que tiene tu clínica.',
        )
      "
    >
      {{ t('Join your clinic', 'Únete a tu clínica') }}
    </AuthTitle>

    <form class="mt-7 flex flex-col gap-[18px]" @submit.prevent="onSubmit">
      <AuthClinicField :clinic="clinic" :readonly="loading" />
      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
      <OnboardingPrimaryButton class="mt-1" :loading="loading" :loading-label="t('Checking…', 'Comprobando…')">
        {{ t('Continue', 'Continuar') }}
      </OnboardingPrimaryButton>
    </form>
  </AuthPage>
</template>
