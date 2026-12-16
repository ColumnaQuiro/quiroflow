<script setup lang="ts">
definePageMeta({ layout: false })

const supabase = useSupabaseClient()
const { gate } = useTwoFactor()
const t = useT()
const authErrorMessage = useAuthErrorMessage()
const email = ref('')
const password = ref('')
const error = ref('')
const loading = ref(false)

// Accounts kept on this browser (composables/useSavedLogins.ts). Signed out,
// they are offered above the form: one click and that login is back, with no
// password. `adding` is the account menu's "Add another account": somebody
// still signed in, here to sign in to one more.
const route = useRoute()
const store = useAccountStore()
const { others: savedLogins, busy: switching, refresh: refreshSavedLogins, keepCurrent, switchTo, forget } = useSavedLogins()
const adding = computed(() => route.query.add !== undefined)
// Signed out by plugins/automation-guard.client.ts: a free trial driven by an
// automated browser.
if (route.query.automated !== undefined) {
  error.value = t('QuiroFlow cannot be used from an automated browser during the free trial.', 'Durante la prueba gratuita QuiroFlow no se puede usar desde un navegador automatizado.')
}
onMounted(async () => {
  await refreshSavedLogins()
  // Reached by typing the address rather than from the menu: the account in
  // use is kept all the same, or signing in below would simply replace it.
  if (adding.value && store.teamMember) await keepCurrent()
  // A kept login that has to give its password again arrives with its
  // address (see askForPassword there).
  try {
    const remembered = sessionStorage.getItem(SAVED_LOGIN_EMAIL_KEY)
    if (remembered) {
      email.value = remembered
      sessionStorage.removeItem(SAVED_LOGIN_EMAIL_KEY)
    }
  } catch {
    // The form starts empty.
  }
})

async function onSubmit() {
  error.value = ''
  loading.value = true
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email: email.value,
    password: password.value,
  })
  if (signInError) {
    loading.value = false
    error.value = authErrorMessage(signInError)
    return
  }
  // Asked here rather than left to middleware/account.global.ts: straight
  // after signInWithPassword, useSupabaseUser() has not caught up yet, so the
  // middleware sees nobody signed in and waves /dashboard through without
  // ever reaching its two-factor check. The session itself is already here.
  const twoFactor = await gate()
  loading.value = false
  // ?next= from a page that needs a sign-in first (pages/oauth/consent.vue),
  // carried through the two-factor step too.
  const next = nextPath()
  // Signing in over another account's session: a full load, so nothing the
  // first account left in memory is shown under the second.
  if (adding.value) {
    window.location.assign(twoFactor === 'ok' ? '/dashboard' : '/two-factor')
    return
  }
  if (twoFactor === 'ok') await navigateTo(next ?? '/dashboard')
  else await navigateTo({ path: '/two-factor', query: next ? { next } : {} })
}

// Only a same-app path, never a full URL someone put in a link -- as
// pages/two-factor.vue reads it.
function nextPath() {
  const next = typeof route.query.next === 'string' ? route.query.next : ''
  return next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/two-factor') ? next : null
}
</script>

<template>
  <OnboardingLayout :trust="false">
    <template #brand-aside>
      <AuthLangToggle />
    </template>

    <template #heading>
      <!-- Not while adding an account: the patient side is another sign-in
           altogether, and would replace the session being kept. -->
      <AuthDoorSwitch v-if="!adding" current="staff" class="mb-7" />
      <h1 class="text-[25px] font-semibold leading-[1.18] tracking-tightTitle text-ink-900 lg:text-[30px]">
        {{ adding ? t('Add another account', 'Añadir otra cuenta') : t('Sign in', 'Inicia sesión') }}
      </h1>
      <p class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted lg:text-[15px]">
        <template v-if="adding">
          {{ t('The account you are in stays signed in on this browser. Change between them from the menu under your name.', 'La cuenta en la que estás sigue abierta en este navegador. Cambia de una a otra desde el menú de tu nombre.') }}
          <a href="/dashboard" class="font-normal text-brand-text hover:text-brand-hover">{{ t('Go back', 'Volver') }}</a>
        </template>
        <template v-else>
          {{ t("Your clinic's calendar, patient records and invoicing.", 'Agenda, fichas y facturación de tu clínica.') }}
        </template>
      </p>
    </template>

    <template #form>
      <!-- Accounts kept on this browser: one click, no password. -->
      <div v-if="savedLogins.length" class="mt-5 lg:mt-[26px]" data-cy="saved-logins">
        <p class="text-[13px] text-ink-muted">{{ t('Accounts on this browser', 'Cuentas en este navegador') }}</p>
        <ul class="mt-2 divide-y divide-line-divider border-y border-line-divider">
          <li v-for="login in savedLogins" :key="login.userId" class="flex items-center gap-3">
            <button
              type="button"
              :disabled="switching || loading"
              data-cy="saved-login"
              class="flex min-w-0 flex-1 flex-col py-2.5 text-left outline-none hover:text-ink-900 focus-visible:shadow-focus disabled:opacity-60"
              @click="switchTo(login.userId)"
            >
              <span class="w-full truncate text-[14px] text-ink-900">{{ login.clinic || login.name || login.email }}</span>
              <span class="w-full truncate text-[12.5px] text-ink-muted">{{ login.tokens ? login.email : t('Sign in again', 'Vuelve a iniciar sesión') }}</span>
            </button>
            <button type="button" class="shrink-0 text-[12.5px] font-normal text-ink-muted hover:text-ink-700" data-cy="saved-login-forget" @click="forget(login.userId)">
              {{ t('Remove', 'Quitar') }}
            </button>
          </li>
        </ul>
        <p class="mt-4 text-[13px] text-ink-muted">{{ t('Or sign in to another one', 'O entra en otra') }}</p>
      </div>

      <form class="flex flex-col gap-[18px]" :class="savedLogins.length ? 'mt-3' : 'mt-5 lg:mt-[26px]'" @submit.prevent="onSubmit">
        <OnboardingFormField id="email" :label="t('Email', 'Correo electrónico')">
          <OnboardingTextInput id="email" v-model="email" type="email" autocomplete="username" required :readonly="loading" />
        </OnboardingFormField>

        <OnboardingFormField id="password" :label="t('Password', 'Contraseña')">
          <template #aside>
            <NuxtLink to="/forgot-password" class="text-[13px] font-normal text-brand-text hover:text-brand-hover">
              {{ t('Forgot your password?', '¿La has olvidado?') }}
            </NuxtLink>
          </template>
          <OnboardingPasswordInput id="password" v-model="password" mode="current" :readonly="loading" />
        </OnboardingFormField>

        <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>

        <OnboardingPrimaryButton class="mt-1" :loading="loading" :loading-label="t('Signing in…', 'Entrando…')">
          {{ t('Sign in', 'Entrar') }}
        </OnboardingPrimaryButton>

        <p class="text-center text-[13.5px] text-ink-muted">
          {{ t('Clinic not on QuiroFlow yet?', '¿Tu clínica aún no usa QuiroFlow?') }}
          <NuxtLink to="/signup" class="font-normal text-brand-text hover:text-brand-hover">{{ t('Create an account', 'Crea una cuenta') }}</NuxtLink>
        </p>
      </form>
    </template>


    <template #preview>
      <OnboardingPreviewCalendar
        eyebrow="QuiroFlow"
        :title="t('Your clinic, in one place', 'Tu clínica, en un solo sitio')"
        :body="
          t(
            'Calendar, patient records, reminders and invoicing, for every clinic in your practice.',
            'Agenda, historiales, recordatorios y facturación, para todas las clínicas de tu consulta.',
          )
        "
      />
    </template>
  </OnboardingLayout>
</template>
