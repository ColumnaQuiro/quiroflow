<script setup lang="ts">
import type { TwoFactorEnrollment } from '../../composables/useTwoFactor'

// Mi cuenta › Seguridad › «Activar» (canvas «Ajustes 11», board 2 pasos):
// setting up an authenticator app in a side panel, as three numbered steps
// -- the app, the QR code, the code it shows -- with Cancelar / Activar at
// the foot. The same enrolment as AuthTwoFactorEnroll, which /two-factor and
// the staff app keep using: only the way it is laid out differs.
//
// Closing it any way but «Activar» drops the half-made factor, so a second
// try does not meet an unverified one left behind.
const emit = defineEmits<{ enabled: []; close: [] }>()

const t = useT()
const { startEnroll, confirmEnroll, cancelEnroll } = useTwoFactor()

const enrollment = ref<TwoFactorEnrollment | null>(null)
const starting = ref(true)
const confirming = ref(false)
const code = ref('')
const error = ref('')
const showKey = ref(false)
const copied = ref(false)

onMounted(async () => {
  const result = await startEnroll()
  starting.value = false
  enrollment.value = result.enrollment
  if (result.error) error.value = result.error
})

// Four characters at a time: 32 characters in one run is where people mistype.
const groupedSecret = computed(() => enrollment.value?.secret.match(/.{1,4}/g)?.join(' ') ?? '')

async function copySecret() {
  if (!enrollment.value) return
  await navigator.clipboard?.writeText(enrollment.value.secret)
  copied.value = true
  setTimeout(() => (copied.value = false), 1500)
}

async function submit() {
  if (!enrollment.value || confirming.value) return
  error.value = ''
  confirming.value = true
  const failure = await confirmEnroll(enrollment.value.factorId, code.value)
  confirming.value = false
  if (failure) {
    error.value = twoFactorErrorText(failure, t)
    code.value = ''
    return
  }
  enrollment.value = null
  emit('enabled')
}

async function close() {
  if (confirming.value) return
  const pending = enrollment.value
  enrollment.value = null
  emit('close')
  if (pending) await cancelEnroll(pending.factorId)
}

const step = 'flex gap-3.5 border-t border-line-row py-4'
const stepNumber = 'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line-control text-[12.5px] tabular-nums text-ink-700'
const stepTitle = 'text-[14.5px] text-ink-900'
const hint = 'text-[13.5px] leading-snug text-ink-500'
</script>

<template>
  <UiSheet :title="t('Two-factor authentication', 'Verificación en dos pasos')" width="sm" :busy="confirming" cy="account-two-factor-panel" @close="close">
    <p :class="hint" class="pb-4">
      {{ t('Every time you sign in, after your password it will ask for a 6-digit code from your phone.', 'Cada vez que inicies sesión, después de la contraseña te pedirá un código de 6 dígitos de tu móvil.') }}
    </p>

    <p v-if="starting" :class="[step, hint]">{{ t('Preparing…', 'Preparando…') }}</p>

    <form v-else-if="enrollment" id="account-two-factor-form" class="border-b border-line-row" @submit.prevent="submit">
      <ol>
        <li :class="step">
          <span :class="stepNumber" aria-hidden="true">1</span>
          <div class="flex min-w-0 flex-col gap-1">
            <span :class="stepTitle">{{ t('Install an authenticator app', 'Instala una app de autenticación') }}</span>
            <span :class="hint">{{ t('Google Authenticator, Microsoft Authenticator or 1Password. Any of them will do.', 'Google Authenticator, Microsoft Authenticator o 1Password. Cualquiera sirve.') }}</span>
          </div>
        </li>
        <li :class="step">
          <span :class="stepNumber" aria-hidden="true">2</span>
          <div class="flex min-w-0 flex-col gap-2.5">
            <span :class="stepTitle">{{ t('Scan this code with the app', 'Escanea este código con la app') }}</span>
            <img :src="enrollment.qrCode" :alt="t('QR code for the authenticator app', 'Código QR para la app de autenticación')" class="h-36 w-36 rounded-ctl border border-line bg-white p-2" />
            <div data-testid="two-factor-secret" :data-secret="enrollment.secret" class="flex flex-col gap-1.5">
              <span :class="hint">
                {{ t("Can't scan it?", '¿No puedes escanearlo?') }}
                <button type="button" class="text-ink-900 underline underline-offset-2" :aria-expanded="showKey" data-cy="account-two-factor-show-key" @click="showKey = !showKey">
                  {{ t('Type the key in by hand', 'Escribe la clave a mano') }}
                </button>
              </span>
              <span v-if="showKey" class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <code class="break-all font-mono text-[13.5px] text-ink-900">{{ groupedSecret }}</code>
                <button type="button" class="inline-flex items-center gap-1.5 text-[13.5px] text-ink-500 hover:text-ink-900" @click="copySecret"><UiCopyIcon :copied="copied" />{{ copied ? t('Copied', 'Copiada') : t('Copy', 'Copiar') }}</button>
              </span>
              <!-- On a phone the QR is on the screen that would have to scan it. -->
              <a :href="enrollment.uri" class="text-[13.5px] text-ink-900 underline underline-offset-2 sm:hidden">
                {{ t('Add to authenticator app on this phone', 'Añadir a la app de autenticación de este móvil') }}
              </a>
            </div>
          </div>
        </li>
        <li :class="step">
          <span :class="stepNumber" aria-hidden="true">3</span>
          <div class="flex min-w-0 flex-col gap-2.5">
            <label for="two-factor-enroll-code" :class="stepTitle">{{ t('Type the code it shows', 'Escribe el código que te muestra') }}</label>
            <input
              id="two-factor-enroll-code"
              v-model="code"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="7"
              placeholder="000 000"
              required
              class="h-9 w-[160px] rounded-ctl border border-line-control bg-surface px-3 text-[15px] tabular-nums tracking-[.2em] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-900 focus:outline-none focus:ring-1 focus:ring-ink-900 touch:h-11"
            />
            <p v-if="error" role="alert" class="text-[13.5px] text-danger-text" data-cy="account-two-factor-error">{{ error }}</p>
          </div>
        </li>
      </ol>
    </form>

    <!-- Set-up could not start: say why; Cancelar is the way out. -->
    <p v-else role="alert" class="border-t border-line-row py-4 text-[13.5px] text-danger-text">{{ error }}</p>

    <template #footer>
      <UiBtn type="button" :disabled="confirming" @click="close">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn v-if="enrollment" type="submit" form="account-two-factor-form" variant="primary" :disabled="confirming" data-cy="account-two-factor-activate">
        {{ confirming ? t('Checking…', 'Comprobando…') : t('Turn on', 'Activar') }}
      </UiBtn>
    </template>
  </UiSheet>
</template>
