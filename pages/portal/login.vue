<script setup lang="ts">
definePageMeta({ layout: false })

const supabase = useSupabaseClient()
const t = useT()
const authErrorMessage = useAuthErrorMessage()
const clinic = useClinicCode()
const email = ref('')
const password = ref('')
const error = ref('')
const loading = ref(false)
const isStaffOnly = useStaffOnlyCheck()

const route = useRoute()
async function onSubmit() {
  error.value = ''
  loading.value = true
  // A code, when there is one, has to be settled before the password goes
  // anywhere: it's what tells claim_patient_profile() which clinic's record
  // to link for a patient signing in for the first time
  // (middleware/portal.global.ts). With none, a patient already linked signs
  // in as they are, and the middleware's unscoped claim covers the rest --
  // it still refuses when the email matches at more than one clinic, which
  // is the case the code exists for.
  if (clinic.code.value.trim()) {
    let slug: string
    try {
      slug = await clinic.resolve()
    } catch {
      loading.value = false
      error.value = t(
        "We couldn't find that clinic code. Check the code your clinic gave you.",
        'No encontramos ese código de clínica. Revisa el que te dio tu clínica.',
      )
      return
    }
    clinic.remember(slug)
  }
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email: email.value,
    password: password.value,
  })
  if (signInError) {
    loading.value = false
    error.value = authErrorMessage(signInError)
    return
  }
  // This door is for patients. A staff account signed in here is refused and
  // pointed at the team sign-in, rather than left in the portal with a
  // session it has no patient record behind (see useStaffOnlyCheck).
  if (await isStaffOnly()) {
    await supabase.auth.signOut({ scope: 'local' })
    loading.value = false
    error.value = t(
      'This is a clinic team account. Use "Sign in as the team" at the bottom of the page.',
      'Esta es una cuenta del equipo de la clínica. Usa «Entra como equipo», al pie de la página.',
    )
    return
  }
  loading.value = false
  // Only somewhere inside the portal: a ?next= from anywhere else is ignored.
  const next = typeof route.query.next === 'string' && route.query.next.startsWith('/portal/') && !route.query.next.startsWith('//') ? route.query.next : '/portal'
  await navigateTo(next)
}

// The clinic's link is passed along to sign-up, so a patient who taps
// "Create your account" does not have to type the code they arrived with.
const signupTo = computed(() => (clinic.code.value ? `/portal/signup?clinic=${encodeURIComponent(clinic.code.value)}` : '/portal/signup'))
</script>

<template>
  <AuthPage>
    <template #brand>
      <AuthClinicBrand :name="clinic.clinicName.value || undefined" />
    </template>
    <template #aside>
      <AuthLangToggle />
    </template>

    <AuthTitle>{{ t('Patient sign in', 'Entra como paciente') }}</AuthTitle>

    <form class="mt-7 flex flex-col gap-[18px]" @submit.prevent="onSubmit">
      <AuthClinicField :clinic="clinic" :readonly="loading" optional />

      <OnboardingFormField id="email" :label="t('Email', 'Correo electrónico')">
        <OnboardingTextInput id="email" v-model="email" type="email" autocomplete="username" required :readonly="loading" />
      </OnboardingFormField>

      <OnboardingFormField id="password" :label="t('Password', 'Contraseña')">
        <template #aside>
          <!-- ?portal=1 is what sends them back to this screen afterwards
               rather than to the staff sign-in. -->
          <NuxtLink to="/forgot-password?portal=1" class="text-[13px] font-normal text-ink-muted hover:text-ink-900">
            {{ t('Forgot your password?', '¿La has olvidado?') }}
          </NuxtLink>
        </template>
        <OnboardingPasswordInput id="password" v-model="password" mode="current" :readonly="loading" />
      </OnboardingFormField>

      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>

      <OnboardingPrimaryButton class="mt-1" :loading="loading" :loading-label="t('Signing in…', 'Entrando…')">
        {{ t('Sign in', 'Entrar') }}
      </OnboardingPrimaryButton>

      <AuthQuietLink :to="signupTo" :label="t('Create your account', 'Crea tu cuenta de paciente')">
        {{ t('First time here?', '¿Primera vez aquí?') }}
      </AuthQuietLink>
    </form>

    <template #footer>
      {{ t('Work at the clinic?', '¿Trabajas en la clínica?') }}
      <NuxtLink to="/login" class="text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900">{{ t('Sign in as the team', 'Entra como equipo') }}</NuxtLink>
    </template>
  </AuthPage>
</template>
