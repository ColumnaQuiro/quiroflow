<script setup lang="ts">
// The full-screen Tap to Pay screens Apple's App Requirements ask for, one at
// a time over whatever is open (useTapToPayOverlay in composables/useTapToPay.ts):
//
//   awareness  once per phone, that this iPhone can take cards (3.1-3.4)
//   location   why the location is needed, before iOS asks for it (1.x)
//   education  how to take a payment, where Apple's own (iOS 18+) is not
//              there: Android and older iOS (4.x)
//
// Mounted once, in layouts/practitioner.vue.
const t = useT()
const { screen, answer } = useTapToPayOverlay()
const { can } = usePractitionerContext()
const iphone = onIphone()
const name = computed(() => (iphone ? t('Tap to Pay on iPhone', 'Tap to Pay en iPhone') : 'Tap to Pay'))
const admin = computed(() => can('settings_access') && can('billing_config'))
// Apple's artwork exists in Spanish and US English; Portuguese and German
// readers get the English one, as the rest of the copy falls back to English.
const { preference } = useLang()
const hero = computed(() => (preference.value === 'es' ? '/apple/tap-to-pay-hero-es.jpg' : '/apple/tap-to-pay-hero-en.jpg'))
</script>

<template>
  <div
    v-if="screen"
    class="fixed inset-0 z-[80] flex flex-col bg-surface px-6"
    style="padding-top: max(env(safe-area-inset-top), 1.5rem); padding-bottom: max(env(safe-area-inset-bottom), 1rem)"
    role="dialog"
    aria-modal="true"
    :data-cy="`tap-to-pay-${screen}`"
  >
    <div class="mx-auto flex w-full max-w-[28rem] flex-1 flex-col justify-center gap-4 overflow-y-auto">
      <template v-if="screen === 'awareness'">
        <!-- Apple's own artwork and approved copy (Marketing Guide, in-app
             banners "Hero"): no drawings of our own of the iPhone or of Tap to
             Pay, and no claims of our own. Headline is part of the image. -->
        <h1 class="sr-only">{{ name }}</h1>
        <div class="overflow-hidden rounded-card bg-white">
          <img :src="hero" alt="" class="block w-full" />
        </div>
        <p class="text-[17px] leading-relaxed text-ink-900">
          {{ t('Accept physical debit and credit cards as well as Apple Pay and other digital wallets. Right on your iPhone.', 'Acepta tarjetas de crédito o débito físicas, Apple Pay y otras carteras digitales. Directamente en el iPhone.') }}
        </p>
        <p v-if="!admin" class="text-[15px] leading-relaxed text-ink-muted">
          {{ t('An owner, or whoever manages the payment settings, enables it once for the clinic.', 'Lo activa una vez para la clínica un propietario o quien gestione los ajustes de pagos.') }}
        </p>
        <p class="text-[13px] text-ink-muted">{{ t('Terms apply.', 'Sujeto a condiciones.') }}</p>
      </template>

      <template v-else-if="screen === 'location'">
        <h1 class="text-[24px] font-semibold leading-tight text-ink-900">{{ t(`${name} uses your location`, `${name} usa tu ubicación`) }}</h1>
        <p class="text-[16px] leading-relaxed text-ink-700">
          {{
            t(
              'Card payments have to record where they are taken. Your phone will now ask to share its location while QuiroFlow takes a payment.',
              'Los pagos con tarjeta tienen que registrar dónde se cobran. Ahora el teléfono te pedirá compartir su ubicación mientras QuiroFlow cobra.',
            )
          }}
        </p>
        <p class="text-[15px] leading-relaxed text-ink-muted">{{ t('It is used only for payments, and nobody sees where you are.', 'Solo se usa para los pagos y nadie ve dónde estás.') }}</p>
      </template>

      <template v-else>
        <h1 class="text-[24px] font-semibold leading-tight text-ink-900">{{ t(`How to take a payment with ${name}`, `Cómo cobrar con ${name}`) }}</h1>
        <ol class="flex flex-col gap-3 text-[16px] leading-relaxed text-ink-700">
          <li>1. {{ t('Charge the visit and pick Tap to Pay. The payment screen opens on your phone.', 'Cobra la cita y elige Tap to Pay. Se abre la pantalla de pago en tu teléfono.') }}</li>
          <li>
            2.
            {{
              iphone
                ? t('The patient holds their card, phone or watch flat against the top of your iPhone until it shows a check mark.', 'El paciente acerca su tarjeta, móvil o reloj a la parte de arriba de tu iPhone hasta que salga la marca de verificación.')
                : t('The patient holds their card, phone or watch flat against the back of your phone until it confirms.', 'El paciente acerca su tarjeta, móvil o reloj a la parte de atrás de tu teléfono hasta que se confirme.')
            }}
          </li>
          <li>3. {{ t('If the card asks for a PIN, the patient enters it on your screen.', 'Si la tarjeta pide el PIN, el paciente lo marca en tu pantalla.') }}</li>
          <li>4. {{ t("The payment goes to your clinic's Stripe account and shows on the visit's receipt.", 'El pago va a la cuenta de Stripe de tu clínica y aparece en el recibo de la cita.') }}</li>
        </ol>
      </template>
    </div>

    <div class="mx-auto flex w-full max-w-[28rem] flex-col gap-1 pt-4">
      <AppButton variant="primary" class="w-full" data-cy="tap-to-pay-overlay-yes" @click="answer(true)">
        {{ screen === 'awareness' ? (admin ? t('Enable now', 'Activar ahora') : t('Learn more', 'Más información')) : screen === 'location' ? t('Continue', 'Continuar') : t('Got it', 'Entendido') }}
      </AppButton>
      <AppButton v-if="screen !== 'education'" variant="quiet" class="w-full" data-cy="tap-to-pay-overlay-no" @click="answer(false)">{{ t('Not now', 'Ahora no') }}</AppButton>
    </div>
  </div>
</template>
