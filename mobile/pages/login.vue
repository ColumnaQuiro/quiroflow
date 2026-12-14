<script setup lang="ts">
const supabase = useSupabaseClient()
const t = useT()
const authErrorMessage = useAuthErrorMessage()
const clinic = useClinicCode()
// The clinic's own name and logo, when it has them (useClinicBrand).
const { brand } = useClinicBrand()
const email = ref('')
const password = ref('')
const error = ref('')
const loading = ref(false)
const isStaffOnly = useStaffOnlyCheck()

// Logins kept on this phone (composables/useSavedLogins.ts, useAppSavedLogins.ts).
// Signed out, they are offered above the form on the team side: Face ID, and
// that login is back with no password. `adding` is Profile's "Añadir otra
// cuenta": somebody still signed in, here to sign in to one more. Without a
// session it is a plain sign-in (a kept login refused by the server lands
// here with its address filled in).
const route = useRoute()
const signedInUser = useSupabaseUser()
const adding = computed(() => route.query.add !== undefined && !!signedInUser.value)
const { others: savedLogins, busy: switching, refresh: refreshSavedLogins, switchTo, forget } = useAppSavedLogins()
const push = usePushNotifications()
onMounted(async () => {
  await refreshSavedLogins()
  // A kept login that has to give its password again arrives with its
  // address (askForPassword in useSavedLogins.ts).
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
async function openSavedLogin(login: { userId: string; email: string; tokens: unknown }) {
  error.value = ''
  // Past its thirty days, or refused before: it needs its password, so the
  // form takes its address and nothing else happens.
  if (!login.tokens) {
    email.value = login.email
    password.value = ''
    return
  }
  // Signed out, the list is the way in for whoever holds the phone, and the
  // lock's "Usar contraseña" leads straight here: Face ID (or the phone's
  // code) first, as for the app itself. Adding, the person is already in.
  if (!adding.value && !(await appLock.verify(t('Open this account', 'Abrir esta cuenta')))) return
  await switchTo(login.userId)
}

// One sign-in serves both sides in the app; which one this device is on is
// whatever /join left behind. Patient unless someone chose the team there:
// "I'm on the team" marks the gate seen and leaves no clinic code. Read at
// setup (the app has no SSR), not on mount, so a patient's phone never
// shows the team side for a frame first.
const side = ref<'staff' | 'patient'>(
  adding.value || (localStorage.getItem('clinic_gate_seen') && !localStorage.getItem('clinic_slug')) ? 'staff' : 'patient',
)
onMounted(async () => {
  clinic.prefill()
  // Adding a login stays on the team side, whatever code the phone has.
  if (adding.value || !clinic.code.value) return
  // A ?clinic= link brings a code nothing stored yet.
  side.value = 'patient'
  try {
    await clinic.resolve()
  } catch {
    /* the generic patient header; /join is one tap away via Change */
  }
})

// Once "I'm on the clinic's team" is tapped on /join, clinic_gate_seen is
// set permanently and there was no way back to /join to instead enter a
// patient's clinic code -- clearing both localStorage keys and returning
// there resets the choice entirely, same fresh state as a new install.
function backToJoin() {
  localStorage.removeItem('clinic_gate_seen')
  localStorage.removeItem('clinic_slug')
  // The code is gone, and that clinic's look with it.
  useClinicBrand().clear()
  navigateTo('/join')
}

// The other way: a patient's device handed to a member of staff. Staff
// resolve through team_members and need no code, so it is dropped (as
// /join's own "I'm on the team" never sets one) and the gate is marked seen.
function switchToStaff() {
  localStorage.setItem('clinic_gate_seen', '1')
  localStorage.removeItem('clinic_slug')
  useClinicBrand().clear()
  clinic.code.value = ''
  clinic.clinicName.value = ''
  side.value = 'staff'
}

function selectSide(next: 'staff' | 'patient') {
  if (next === 'patient') backToJoin()
  else switchToStaff()
}

// "Entrar con Face ID": the app lost its session (a reinstall, iOS clearing
// the WebView's storage) but the sign-in kept in the Keychain is still there
// -- see composables/useAppLock.ts. Not after signing out: that forgets it.
const appLock = useAppLock()
onMounted(() => appLock.init())
const faceIdBusy = ref(false)
async function signInWithFaceId() {
  error.value = ''
  faceIdBusy.value = true
  const result = await appLock.signIn()
  faceIdBusy.value = false
  if (result === 'ok') await navigateTo('/')
  else if (result === 'expired') error.value = t('That sign-in has expired. Enter your password.', 'Ese acceso ha caducado. Introduce tu contraseña.')
}

async function onSubmit() {
  error.value = ''
  loading.value = true
  // Adding a login over the one in use: its push token goes with it, as when
  // changing account (useAppSavedLogins.ts), and comes back if this fails.
  if (adding.value) await push.unregister()
  const { data: signedIn, error: signInError } = await supabase.auth.signInWithPassword({
    email: email.value,
    password: password.value,
  })
  loading.value = false
  if (signInError) {
    if (adding.value) void push.register()
    error.value = authErrorMessage(signInError)
    return
  }
  if (adding.value) {
    // A full load, so nothing of the first clinic stays in memory under the
    // second; pages/index.vue asks for the code where one is owed.
    loading.value = true
    await appLock.keep(signedIn.session?.refresh_token)
    await useHomeWidget().clear()
    markJustSwitched()
    window.location.assign('/')
    return
  }
  // The patient side is for patients. A staff account signed in here used to
  // land on its staff tabs regardless (pages/index.vue routes by identity,
  // not by door), so the door the person chose meant nothing. Refuse it and
  // point at the team side; useStaffOnlyCheck explains the checks.
  if (side.value === 'patient') {
    loading.value = true
    const staffOnly = await isStaffOnly()
    if (staffOnly) {
      await supabase.auth.signOut({ scope: 'local' })
      loading.value = false
      error.value = t(
        "This is a clinic team account. Choose \"Clinic team\" above to sign in.",
        'Esta es una cuenta del equipo de la clínica. Elige arriba «Equipo de la clínica» para entrar.',
      )
      return
    }
    loading.value = false
  }
  // Blur explicitly and give the keyboard-dismiss animation a beat to finish
  // before the route change -- navigating while it's still mid-resize can
  // leave the new page measuring itself against a WebView frame that hasn't
  // caught up yet, clipping content at the edge.
  ;(document.activeElement as HTMLElement | null)?.blur()
  await new Promise((resolve) => setTimeout(resolve, 350))
  await navigateTo('/')
}
</script>

<template>
  <OnboardingLayout :trust="false" embedded>
    <template v-if="side === 'patient'" #brand>
      <AuthClinicBrand :name="clinic.clinicName.value || undefined" />
    </template>

    <template #heading>
      <!-- Not while adding an account: the patient side is another sign-in
           altogether, and would replace the session being kept. -->
      <AuthDoorSwitch v-if="!adding" :current="side" buttons class="mb-7" @select="selectSide" />
      <h1 class="text-[25px] font-semibold leading-[1.18] tracking-tightTitle text-ink-900">
        {{ adding ? t('Add another account', 'Añadir otra cuenta') : side === 'patient' ? t('Patient sign in', 'Entra como paciente') : t('Sign in', 'Inicia sesión') }}
      </h1>
      <p class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted">
        <template v-if="adding">
          {{ t('The account you are in stays signed in on this phone. Change between them from Profile.', 'La cuenta en la que estás sigue abierta en este móvil. Cambia de una a otra desde Perfil.') }}
          <NuxtLink to="/profile" class="font-normal text-brand-text" data-cy="login-add-back">{{ t('Go back', 'Volver') }}</NuxtLink>
        </template>
        <template v-else>
          {{
            side === 'patient'
              ? t('Your appointments, invoices and documents.', 'Tus citas, facturas y documentos de la clínica.')
              : t('Your day, your patients and their visits.', 'Tu día, tus pacientes y sus visitas.')
          }}
        </template>
      </p>
    </template>

    <template #form>
      <!-- Logins kept on this phone: Face ID, no password. The team side
           only, since only staff logins are ever kept. -->
      <div v-if="side === 'staff' && savedLogins.length" class="mt-5" data-cy="saved-logins">
        <p class="text-[13px] text-ink-muted">{{ t('Accounts on this phone', 'Cuentas en este móvil') }}</p>
        <ul class="mt-2 divide-y divide-line-divider border-y border-line-divider">
          <li v-for="login in savedLogins" :key="login.userId" class="flex items-center gap-3">
            <button
              type="button"
              :disabled="switching || loading"
              data-cy="saved-login"
              class="flex min-h-12 min-w-0 flex-1 flex-col justify-center py-2 text-left disabled:opacity-60"
              @click="openSavedLogin(login)"
            >
              <span class="w-full truncate text-[14.5px] text-ink-900">{{ login.clinic || login.name || login.email }}</span>
              <span class="w-full truncate text-[12.5px] text-ink-muted">{{ login.tokens ? login.email : t('Sign in again', 'Vuelve a iniciar sesión') }}</span>
            </button>
            <button type="button" class="min-h-11 shrink-0 px-1 text-[13px] font-normal text-ink-muted" data-cy="saved-login-forget" @click="forget(login.userId)">
              {{ t('Remove', 'Quitar') }}
            </button>
          </li>
        </ul>
        <p class="mt-4 text-[13px] text-ink-muted">{{ t('Or sign in to another one', 'O entra en otra') }}</p>
      </div>

      <form class="flex flex-col gap-[18px]" :class="side === 'staff' && savedLogins.length ? 'mt-3' : 'mt-5'" @submit.prevent="onSubmit">
        <div
          v-if="side === 'patient' && clinic.clinicName.value"
          class="flex items-center gap-2.5 rounded-card border border-line bg-surface shadow-card-subtle px-3 py-2.5"
          data-testid="clinic-chip"
        >
          <img v-if="brand?.logoUrl" :src="brand.logoUrl" alt="" class="h-[34px] w-[34px] shrink-0 rounded-ctl object-contain" data-testid="clinic-chip-logo" />
          <span
            v-else
            aria-hidden="true"
            class="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl bg-brand text-[12.5px] font-semibold text-brand-on"
          >{{ (brand?.name ?? clinic.clinicName.value).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() }}</span>
          <div class="min-w-0 flex-1">
            <p class="truncate text-[14px] font-normal text-ink-900">{{ brand?.name ?? clinic.clinicName.value }}</p>
            <p class="truncate text-[12px] text-ink-muted">{{ t('Clinic code', 'Código') }}: {{ clinic.code.value }}</p>
          </div>
          <button type="button" class="rounded-ctlSm px-2 py-1 text-[13px] font-normal text-brand-text" @click="backToJoin">
            {{ t('Change', 'Cambiar') }}
          </button>
        </div>

        <OnboardingFormField id="email" :label="t('Email', 'Correo electrónico')">
          <OnboardingTextInput id="email" v-model="email" type="email" autocomplete="username" required :readonly="loading" />
        </OnboardingFormField>

        <OnboardingFormField id="password" :label="t('Password', 'Contraseña')">
          <template #aside>
            <NuxtLink to="/forgot-password" class="text-[13px] font-normal text-brand-text">
              {{ t('Forgot your password?', '¿La has olvidado?') }}
            </NuxtLink>
          </template>
          <OnboardingPasswordInput id="password" v-model="password" mode="current" :readonly="loading" />
        </OnboardingFormField>

        <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>

        <OnboardingPrimaryButton class="mt-1" :loading="loading" :loading-label="t('Signing in…', 'Entrando…')">
          {{ t('Sign in', 'Entrar') }}
        </OnboardingPrimaryButton>

        <button
          v-if="!adding && appLock.native() && appLock.enabled.value && appLock.biometry.value"
          type="button"
          class="min-h-11 rounded-ctl border border-line-control bg-surface px-4 text-[15px] font-normal text-ink-900"
          :disabled="faceIdBusy"
          data-cy="login-faceid"
          @click="signInWithFaceId"
        >
          {{ t(`Sign in with ${appLock.label.value}`, `Entrar con ${appLock.label.value}`) }}
        </button>

        <p v-if="side === 'patient'" class="text-center text-[13.5px] text-ink-muted">
          {{ t('First time here?', '¿Primera vez aquí?') }}
          <NuxtLink to="/signup" class="font-normal text-brand-text">{{ t('Create your account', 'Crea tu cuenta de paciente') }}</NuxtLink>
        </p>
      </form>
    </template>


    <template #preview>
      <AuthPreviewPortal v-if="side === 'patient'" :clinic-name="clinic.clinicName.value || undefined" />
      <OnboardingPreviewCalendar
        v-else
        eyebrow="QuiroFlow"
        :title="t('Your clinic, in one place', 'Tu clínica, en un solo sitio')"
        :body="t('Your day, your patients and their visits, from your phone.', 'Tu día, tus pacientes y sus visitas, desde el móvil.')"
      />
    </template>
  </OnboardingLayout>
</template>
