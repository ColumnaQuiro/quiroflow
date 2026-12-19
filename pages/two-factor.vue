<script setup lang="ts">
import type { TwoFactorGate } from '../composables/useTwoFactor'

// Where middleware/account.global.ts sends a signed-in session that has not
// satisfied two-factor yet -- straight after the password on /login, or on
// any later visit with a password-only session. Two cases:
//   verify -- they have an authenticator set up: ask for the code.
//   enroll -- their clinic requires it and they have none: set one up now.
definePageMeta({ layout: false })

const route = useRoute()
const supabase = useSupabaseClient()
const user = useSupabaseUser()
const store = useAccountStore()
const { gate } = useTwoFactor()
const t = useT()

const mode = ref<TwoFactorGate | null>(null)

// Only a same-app path, never a full URL someone put in a link.
function nextPath() {
  const next = typeof route.query.next === 'string' ? route.query.next : ''
  return next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/two-factor') ? next : '/dashboard'
}

onMounted(async () => {
  mode.value = await gate()
  if (mode.value === 'ok') await navigateTo(nextPath(), { replace: true })
})

async function done() {
  // The account store may already have loaded (and come back empty) under
  // the password-only session; load it again under the verified one.
  store.reset()
  await navigateTo(nextPath(), { replace: true })
}

async function signOut() {
  await supabase.auth.signOut({ scope: 'local' })
  // See components/AppAccountMenu.vue: the claims can outlive the session.
  user.value = null
  store.reset()
  await navigateTo('/login')
}
</script>

<template>
  <!-- The step straight after /login, so the same frame (AuthPage). -->
  <AuthPage>
    <template #aside>
      <AuthLangToggle />
    </template>

    <AuthTitle
      :sub="
        mode === 'enroll'
          ? t('Your clinic requires a code from an authenticator app every time you sign in. Set it up once to continue.', 'Tu clínica exige un código de una app de autenticación cada vez que inicias sesión. Configúralo una vez para continuar.')
          : undefined
      "
    >
      {{ mode === 'enroll' ? t('Set up two-factor authentication', 'Configura la verificación en dos pasos') : t('Two-factor authentication', 'Verificación en dos pasos') }}
    </AuthTitle>

    <div class="mt-7">
      <AuthTwoFactorCode v-if="mode === 'verify'" @verified="done" />
      <AuthTwoFactorEnroll v-else-if="mode === 'enroll'" required @enabled="done" />
      <p v-else class="text-sm text-ink-muted">{{ t('Loading…', 'Cargando…') }}</p>
      <button type="button" class="mt-6 text-[13.5px] font-normal text-ink-muted hover:text-ink-700" @click="signOut">
        {{ t('Sign out', 'Cerrar sesión') }}
      </button>
    </div>
  </AuthPage>
</template>
