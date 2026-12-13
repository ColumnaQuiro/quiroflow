<script setup lang="ts">
definePageMeta({ layout: false })

const supabase = useSupabaseClient()
const t = useT()

// Handed over through sessionStorage rather than the URL -- see signup.vue.
const email = ref('')
const resendIn = ref(60)
const resending = ref(false)
const resendError = ref('')
const resent = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  try {
    email.value = sessionStorage.getItem('signup_pending_email') ?? ''
  } catch {
    // Storage blocked; the copy falls back to a generic phrasing below.
  }
  timer = setInterval(() => {
    if (resendIn.value > 0) resendIn.value -= 1
  }, 1000)
})
onBeforeUnmount(() => clearInterval(timer))

// m:ss, so a full minute reads 1:00 rather than 0:60.
const countdown = computed(() => `${Math.floor(resendIn.value / 60)}:${String(resendIn.value % 60).padStart(2, '0')}`)

async function resend() {
  if (resendIn.value > 0 || resending.value || !email.value) return
  resending.value = true
  resendError.value = ''
  resent.value = false
  const { error } = await supabase.auth.resend({ type: 'signup', email: email.value })
  resending.value = false
  if (error) {
    resendError.value = error.message
    return
  }
  resent.value = true
  resendIn.value = 60
}
</script>

<template>
  <OnboardingLayout align="start">
    <template #stepper>
      <OnboardingStepper :current="1" :name-override="t('Confirm your email', 'Confirma tu correo')" />
    </template>

    <template #heading>
      <h1 class="text-[24px] font-semibold leading-[1.2] tracking-tightTitle text-ink-900 lg:text-[28px]">
        {{ t('Check your email', 'Revisa tu correo') }}
      </h1>
      <p class="mt-2 text-[14.5px] leading-[1.6] text-ink-muted lg:text-[15px]">
        <template v-if="email">
          {{ t('We sent a link to', 'Te hemos enviado un enlace a') }}
          <span class="text-ink-900">{{ email }}</span>.
        </template>
        <template v-else>
          {{ t('We sent a link to the address you just used.', 'Te hemos enviado un enlace a la dirección que acabas de usar.') }}
        </template>
        {{ t(`Open it and you carry on here, at step 2.`, 'Ábrelo y sigues aquí, en el paso 2.') }}
      </p>
    </template>

    <template #form>
      <p class="mt-6 text-[13.5px] leading-[1.5] text-ink-muted lg:mt-7">
        {{ t('It expires in 60 minutes and works only once.', 'Caduca en 60 minutos y solo vale una vez.') }}
      </p>

      <div class="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line-divider pt-5 text-[14px]">
        <button
          type="button"
          class="text-ink-900 hover:underline disabled:cursor-default disabled:text-ink-muted disabled:no-underline"
          :disabled="resendIn > 0 || resending || !email"
          data-cy="check-email-resend"
          @click="resend"
        >
          <template v-if="resending">{{ t('Sending…', 'Enviando…') }}</template>
          <template v-else-if="resendIn > 0">{{ t(`Resend link in ${countdown}`, `Reenviar enlace en ${countdown}`) }}</template>
          <template v-else>{{ t('Resend link', 'Reenviar enlace') }}</template>
        </button>
        <NuxtLink to="/signup" class="text-ink-muted hover:text-ink-900">{{ t('Use a different address', 'Usar otra dirección') }}</NuxtLink>
        <span v-if="resent && resendIn > 0" class="text-[13px] text-ink-muted" role="status">{{ t('Sent again.', 'Enviado de nuevo.') }}</span>
      </div>
      <p v-if="resendError" role="alert" class="mt-2 text-[12.5px] text-danger-text">{{ resendError }}</p>

      <p class="mt-5 text-[13px] leading-[1.55] text-ink-muted">
        {{ t('Nothing arrived? Check spam or write to us at', '¿No llega? Mira en spam o escríbenos a') }}
        <a href="mailto:hola@quiroflow.com" class="text-ink-900 hover:underline">hola@quiroflow.com</a>.
      </p>
    </template>

    <template #preview>
      <OnboardingPreviewEmail :email="email || t('your address', 'tu dirección')" />
    </template>
  </OnboardingLayout>
</template>
