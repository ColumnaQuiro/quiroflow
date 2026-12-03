<script setup lang="ts">
definePageMeta({ layout: false })

const user = useSupabaseUser()
const t = useT()

// Where the confirmation email's link lands. When it signs the person in,
// they go on to their side of the app. It does not always: a link from an
// account made in the app opens in the phone's browser, which has never seen
// that sign-up, and the code in the URL cannot be exchanged for a session
// without the verifier the app kept. Supabase has already confirmed the email
// by the time it redirects here, but this page used to wait for a session
// that was never coming and spin forever -- which a patient reads as "the
// confirmation failed", and the clinic heard as "account not created".
//
// So it gives up waiting after a few seconds and says what is true: the email
// is confirmed, go back and sign in. A link Supabase refused (expired, already
// used) comes back with error_code in the query or the hash, and says so at
// once.
type State = 'waiting' | 'confirmed' | 'failed'
const state = ref<State>('waiting')
const expired = ref(false)
const intent = ref<string | null>(null)

watch(
  user,
  (value) => {
    if (!value) return
    // This browser's flag, else the account's own (set at sign-up): the
    // link is often opened on another device, or came from the app.
    const flag = localStorage.getItem('signup_intent') ?? (value.user_metadata as { signup_intent?: string } | undefined)?.signup_intent
    localStorage.removeItem('signup_intent')
    navigateTo(flag === 'portal' ? '/portal' : '/dashboard')
  },
  { immediate: true },
)

let timer: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  intent.value = localStorage.getItem('signup_intent')
  const params = new URLSearchParams(window.location.search)
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const errorCode = params.get('error_code') ?? hash.get('error_code') ?? params.get('error') ?? hash.get('error')
  if (errorCode) {
    expired.value = errorCode === 'otp_expired'
    state.value = 'failed'
    return
  }
  timer = setTimeout(() => {
    if (!user.value) state.value = 'confirmed'
  }, 8000)
})
onBeforeUnmount(() => clearTimeout(timer))

// /login sends a patient's session on to /portal anyway; this only saves the
// clinic-flavoured page when this browser knows it was a patient sign-up.
const loginPath = computed(() => (intent.value === 'portal' ? '/portal/login' : '/login'))
</script>

<template>
  <div class="flex min-h-screen items-center justify-center bg-surface-page px-4 py-10" role="status" data-cy="confirm-email">
    <BookingResult v-if="state === 'waiting'" tone="pending" :title="t('Confirming your email…', 'Confirmando tu correo…')" />

    <BookingResult v-else-if="state === 'confirmed'" tone="success" :title="t('Your email is confirmed', 'Tu correo está confirmado')" data-cy="confirm-email-done">
      <p>
        {{ t(
          'Go back to the app (or the page where you signed up) and sign in with your email and password.',
          'Vuelve a la app (o a la página donde te registraste) e inicia sesión con tu correo y tu contraseña.',
        ) }}
      </p>
      <template #actions>
        <NuxtLink :to="loginPath" class="text-[13px] font-normal text-brand hover:text-brand-hover">{{ t('Or sign in here', 'O inicia sesión aquí') }}</NuxtLink>
      </template>
    </BookingResult>

    <BookingResult v-else tone="danger" :title="expired ? t('This link has expired', 'Este enlace ha caducado') : t('This link is no longer valid', 'Este enlace ya no es válido')" data-cy="confirm-email-failed">
      <p>
        {{ t(
          'If you already confirmed your email, just sign in. If not, sign in and ask for a new confirmation email.',
          'Si ya confirmaste tu correo, inicia sesión sin más. Si no, intenta entrar y pide un nuevo correo de confirmación.',
        ) }}
      </p>
      <template #actions>
        <NuxtLink :to="loginPath" class="text-[13px] font-normal text-brand hover:text-brand-hover">{{ t('Sign in', 'Iniciar sesión') }}</NuxtLink>
      </template>
    </BookingResult>
  </div>
</template>
