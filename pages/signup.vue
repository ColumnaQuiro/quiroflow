<script setup lang="ts">
definePageMeta({ layout: false })

const route = useRoute()
const supabase = useSupabaseClient()
const authPasswordError = useAuthPasswordError()
const t = useT()

const email = ref('')
const password = ref('')
// 'taken' renders with a link out (the #error slot); the others are plain.
const emailError = ref<'' | 'missing' | 'invalid' | 'disposable' | 'taken'>('')
const passwordError = ref('')
const formError = ref('')
const loading = ref(false)
const emailField = ref<{ focus: () => void } | null>(null)
const passwordField = ref<{ focus: () => void } | null>(null)

const emailErrorText = computed(() =>
  emailError.value === 'missing'
    ? t('Enter your email address.', 'Escribe tu correo electrónico.')
    : emailError.value === 'invalid'
      ? t('That doesn’t look like an email address. Check it for typos.', 'Eso no parece un correo electrónico. Revisa que esté bien escrito.')
      : emailError.value === 'disposable'
        ? t(
            'Temporary email addresses can’t be used to create an account. Use the address you normally use for your clinic.',
            'No se pueden usar correos temporales para crear una cuenta. Usa el correo que utilizas normalmente en tu clínica.',
          )
        : undefined,
)

// Carries a "Refer Your Friends!" link's ?ref=<account slug> through the
// two-step signup -> onboarding flow (the account referring row doesn't
// exist until onboarding.vue's create_account_with_owner call) the same
// way signup_intent already does for the staff-vs-patient distinction.
onMounted(() => {
  const ref = route.query.ref
  if (typeof ref === 'string' && ref) localStorage.setItem('signup_referred_by', ref)
  // A link from the Blind Spot page (?product=blind-spot) signs up for that
  // product alone; onboarding.vue reads it and ticks its box.
  if (route.query.product === 'blind-spot') localStorage.setItem('signup_product', 'blind_spot')

  // Same trick, same reason, for where the visitor came from: the account
  // does not exist until onboarding.vue, and by then the query string that
  // brought them here is long gone. The marketing site forwards gclid and
  // the utm_* set onto this URL; the referrer is the fallback when an ad
  // network sent nothing. Written only when there is something to write, so
  // a direct visit never overwrites an earlier ad click in the same browser.
  const attribution: Record<string, string> = {}
  for (const key of ['gclid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term']) {
    const value = route.query[key]
    if (typeof value === 'string' && value) attribution[key] = value.slice(0, 200)
  }
  if (!Object.keys(attribution).length && document.referrer && !document.referrer.includes(location.host)) {
    attribution.referrer = document.referrer.slice(0, 200)
  }
  if (Object.keys(attribution).length) localStorage.setItem('signup_attribution', JSON.stringify(attribution))
})

// Supabase reports a taken address through a handful of wordings depending on
// whether confirmations are on. All of them mean the same thing to a clinic
// owner, and all of them deserve a route out rather than a raw API string.
function isAlreadyRegistered(message: string) {
  return /already registered|already exists|already been registered/i.test(message)
}

async function onSubmit() {
  if (loading.value) return
  emailError.value = ''
  passwordError.value = ''
  formError.value = ''
  // Checked here because the form is novalidate: left to Supabase, an empty
  // address comes back as "Anonymous sign-ins are disabled", in English.
  const typed = email.value.trim()
  if (!typed) emailError.value = 'missing'
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed)) emailError.value = 'invalid'
  if (!password.value) passwordError.value = t('Choose a password.', 'Elige una contraseña.')
  if (emailError.value || passwordError.value) {
    await nextTick()
    if (emailError.value) emailField.value?.focus()
    else passwordField.value?.focus()
    return
  }
  email.value = typed
  loading.value = true
  // Throwaway inboxes (10minemail and the like) are refused before an auth
  // user exists. A failed check lets the signup through: it is a filter, not
  // a gate a real clinic should ever be stuck behind.
  const check = await $fetch<{ disposable: boolean }>('/api/signup/check-email', {
    method: 'POST',
    body: { email: typed },
  }).catch(() => null)
  if (check?.disposable) {
    loading.value = false
    emailError.value = 'disposable'
    await nextTick()
    emailField.value?.focus()
    return
  }
  localStorage.setItem('signup_intent', 'staff')
  const { data, error: signUpError } = await supabase.auth.signUp({
    email: email.value,
    password: password.value,
    // Which Terms and Privacy policy the line under the button linked to.
    // The database records it as the user is created (legal_acceptances),
    // so the acceptance does not depend on any later call succeeding.
    options: { data: { legal_version: LEGAL_VERSION } },
  })
  loading.value = false
  if (signUpError) {
    if (isAlreadyRegistered(signUpError.message)) {
      emailError.value = 'taken'
      await nextTick()
      emailField.value?.focus()
    } else {
      formError.value = authPasswordError(signUpError)
    }
    return
  }
  // An email that already has an account: with email confirmation on,
  // Supabase answers without an error (so as not to reveal who is signed up)
  // and with no identities on the user. It used to read as "check your email"
  // for a link that was never sent. An EMPTY list, not a missing one: a
  // response without the field says nothing either way.
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    emailError.value = 'taken'
    await nextTick()
    emailField.value?.focus()
    return
  }
  if (data.session) {
    // Email confirmation is disabled on this project — session is live already.
    await navigateTo('/onboarding')
    return
  }
  // Handed over out of band rather than in the URL: the address is personal
  // data, and a query string ends up in history, logs and referrers.
  try {
    sessionStorage.setItem('signup_pending_email', email.value)
  } catch {
    // Private mode with storage blocked -- the next page falls back to a
    // generic "the address you just used".
  }
  await navigateTo('/check-email')
}
</script>

<template>
  <OnboardingLayout>
    <template #stepper>
      <OnboardingStepper :current="1" />
    </template>

    <template #heading>
      <h1 class="text-[25px] font-semibold leading-[1.18] tracking-tightTitle text-ink-900 lg:text-[30px]">
        {{ t('Create your account', 'Crea tu cuenta') }}
      </h1>
      <p class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted lg:mt-[11px] lg:text-[15px]">
        {{
          t(
            'Calendar, records, reminders and invoicing for all your clinics, in one account.',
            'Agenda, historiales, recordatorios y facturación de todas tus clínicas, en una cuenta.',
          )
        }}
      </p>
    </template>

    <template #form>
      <form class="mt-5 flex flex-col gap-[18px] lg:mt-[30px]" novalidate @submit.prevent="onSubmit">
        <OnboardingFormField id="email" :label="t('Email', 'Correo electrónico')" :error="emailErrorText" :invalid="emailError === 'taken'">
          <OnboardingTextInput
            id="email"
            ref="emailField"
            v-model="email"
            type="email"
            autocomplete="email"
            required
            :readonly="loading"
            :invalid="!!emailError"
            :described-by="emailError ? 'email-error' : undefined"
          />
          <template v-if="emailError === 'taken'" #error>
            {{ t('That email already has a QuiroFlow account.', 'Ese correo ya tiene una cuenta de QuiroFlow.') }}
            <NuxtLink to="/login" class="font-normal text-danger-text underline">{{ t('Sign in', 'Inicia sesión') }}</NuxtLink>
            {{ t('instead, or use a different address.', 'o usa otra dirección.') }}
          </template>
        </OnboardingFormField>

        <OnboardingFormField id="password" :label="t('Password', 'Contraseña')" :error="passwordError">
          <OnboardingPasswordInput
            id="password"
            ref="passwordField"
            v-model="password"
            :readonly="loading"
            :invalid="!!passwordError"
            :described-by="passwordError ? 'password-error' : undefined"
          />
        </OnboardingFormField>

        <p v-if="formError" role="alert" class="text-[12.5px] text-danger-text">{{ formError }}</p>

        <OnboardingPrimaryButton
          class="mt-1.5"
          :loading="loading"
          :loading-label="t('Creating account…', 'Creando la cuenta…')"
        >
          {{ t('Create account', 'Crear cuenta') }}
        </OnboardingPrimaryButton>

        <p class="text-center text-[12.5px] leading-relaxed text-ink-muted" data-cy="signup-legal">
          {{ t('By creating an account you accept the', 'Al crear la cuenta aceptas las') }}
          <NuxtLink to="/legal/terms" target="_blank" class="text-ink-900 underline decoration-line-control underline-offset-2 hover:decoration-ink-900">{{ t('Terms of service', 'Condiciones del servicio') }}</NuxtLink>
          {{ t('and the', 'y el') }}
          <NuxtLink to="/legal/dpa" target="_blank" class="text-ink-900 underline decoration-line-control underline-offset-2 hover:decoration-ink-900">{{ t('Data processing agreement', 'Contrato de encargado del tratamiento') }}</NuxtLink>{{ t(', and confirm you have read the', ', y confirmas que has leído la') }}
          <NuxtLink to="/legal/privacy" target="_blank" class="text-ink-900 underline decoration-line-control underline-offset-2 hover:decoration-ink-900">{{ t('Privacy policy', 'Política de privacidad') }}</NuxtLink>.
        </p>

        <p v-if="loading" class="flex items-center justify-center gap-1.5 text-[12.5px] text-ink-muted">
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-[13px] w-[13px]">
            <rect x="3.4" y="7" width="9.2" height="6.4" rx="1.8" stroke="currentColor" stroke-width="1.4" />
            <path d="M5.6 7V5.3a2.4 2.4 0 0 1 4.8 0V7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          </svg>
          <span>{{ t('Your data is stored encrypted, on servers in the EU.', 'Tus datos se guardan cifrados, en servidores de la UE.') }}</span>
        </p>

        <p v-else class="text-center text-[13.5px] text-ink-muted">
          {{ t('Already using QuiroFlow?', '¿Ya usas QuiroFlow?') }}
          <NuxtLink to="/login" class="text-ink-900 hover:underline">{{ t('Sign in', 'Inicia sesión') }}</NuxtLink>
        </p>
      </form>
    </template>

    <template #preview>
      <OnboardingPreviewCalendar />
    </template>
  </OnboardingLayout>
</template>
