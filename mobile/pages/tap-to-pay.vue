<script setup lang="ts">
// Profile › Tap to Pay: where a clinic enables Tap to Pay on this phone and
// comes back to learn how it works (Tap to Pay on iPhone App Requirements
// 3.5-3.9, 4.7). Enabling on iPhone is Apple's terms, accepted once per
// clinic by someone allowed to change the payment settings; on Android there
// are none, so it only explains the location and connects. The clinic
// switches Tap to Pay itself on in Settings › Payments on the web, which
// needs its street address for Stripe.
definePageMeta({ layout: 'practitioner' })

const t = useT()
const { context } = usePractitionerContext()
const iphone = onIphone()
const supported = tapToPayPlatform(useRuntimeConfig().public.tapToPayIphone === true)
const tap = useTapToPay()
const loading = ref(true)
onMounted(async () => {
  await tap.load()
  loading.value = false
})
const name = computed(() => (iphone ? t('Tap to Pay on iPhone', 'Tap to Pay en iPhone') : 'Tap to Pay'))
const location = computed(() => tap.locationFor(context.value?.clinicId))
const enabled = computed(() => !!location.value && (!iphone || location.value.appleTermsAccepted))
const progress = computed(() => (tap.configuring.value == null ? '' : ` ${Math.round(tap.configuring.value * 100)}%`))

async function enable() {
  if (location.value) await tap.enable(location.value)
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <AppPageHeader :title="name" back @back="navigateTo('/profile')" />
    <AppSkeletonList v-if="loading" :rows="3" class="flex-1" />
    <div v-else class="flex-1 space-y-5 overflow-y-auto px-4 py-5 md:px-[max(1.5rem,calc((100%_-_44rem)/2))]" data-cy="tap-to-pay-page">
      <p class="text-[15px] leading-relaxed text-ink-700">
        {{
          iphone
            ? t('Take contactless cards, Apple Pay and other digital wallets on this iPhone when you charge a visit, with no extra hardware.', 'Cobra con tarjetas sin contacto, Apple Pay y otras carteras digitales en este iPhone al cobrar una cita, sin ningún aparato más.')
            : t('Take contactless cards and digital wallets on this phone when you charge a visit, with no extra hardware.', 'Cobra con tarjetas sin contacto y carteras digitales en este teléfono al cobrar una cita, sin ningún aparato más.')
        }}
      </p>

      <div class="border-y border-line py-4" data-cy="tap-to-pay-state">
        <p v-if="!supported" class="text-[15px] text-ink-900">{{ t('Tap to Pay is not available on this phone.', 'Tap to Pay no está disponible en este teléfono.') }}</p>
        <template v-else-if="!location">
          <p class="text-[15px] font-medium text-ink-900">{{ t('Not switched on for this clinic', 'No está activado en esta clínica') }}</p>
          <p class="mt-1 text-[14px] leading-relaxed text-ink-muted">
            {{
              tap.canAcceptTerms.value
                ? t("Switch it on in Settings › Payments on the web: it needs the clinic's street address for Stripe.", 'Actívalo en Ajustes › Pagos en la web: necesita la dirección de la clínica para Stripe.')
                : t('Ask an owner, or whoever manages the payment settings, to switch it on.', 'Pide a un propietario, o a quien gestione los ajustes de pagos, que lo active.')
            }}
          </p>
        </template>
        <template v-else-if="tapToPayIosTooOld()">
          <p class="text-[15px] font-medium text-ink-900">{{ t('Update iOS to use it', 'Actualiza iOS para usarlo') }}</p>
          <p class="mt-1 text-[14px] leading-relaxed text-ink-muted">{{ t('Tap to Pay on iPhone needs iOS 17.6 or later: Settings › General › Software Update.', 'Tap to Pay en iPhone necesita iOS 17.6 o posterior: Ajustes › General › Actualización de software.') }}</p>
        </template>
        <template v-else-if="enabled">
          <p class="text-[15px] font-medium text-ink-900">{{ t('Enabled', 'Activado') }}</p>
          <p class="mt-1 text-[14px] leading-relaxed text-ink-muted">{{ t(`Charge a visit and pick «${name}», first among the ways to pay.`, `Cobra una cita y elige «${name}», la primera de las formas de pago.`) }}</p>
        </template>
        <template v-else>
          <p class="text-[15px] font-medium text-ink-900">{{ t('Not enabled yet', 'Aún no está activado') }}</p>
          <p class="mt-1 text-[14px] leading-relaxed text-ink-muted">
            {{
              tap.canAcceptTerms.value
                ? t("Enabling it asks you to accept Apple's Tap to Pay terms with the clinic's Apple ID, once for the whole clinic.", 'Al activarlo, Apple te pide aceptar sus condiciones de Tap to Pay con el Apple ID de la clínica, una sola vez para toda la clínica.')
                : t('Ask an owner, or whoever manages the payment settings, to enable it from their iPhone.', 'Pide a un propietario, o a quien gestione los ajustes de pagos, que lo active desde su iPhone.')
            }}
          </p>
          <AppButton v-if="tap.canAcceptTerms.value" variant="primary" class="mt-3 w-full" :disabled="tap.step.value === 'enabling'" data-cy="tap-to-pay-enable" @click="enable">
            {{ tap.step.value === 'enabling' ? t(`Setting up…${progress}`, `Configurando…${progress}`) : t(`Enable ${name}`, `Activar ${name}`) }}
          </AppButton>
        </template>
        <p v-if="tap.error.value" role="alert" class="mt-3 text-[14px] text-ink-900" data-cy="tap-to-pay-error">{{ tap.error.value }}</p>
      </div>

      <AppButton v-if="supported" class="w-full" data-cy="tap-to-pay-learn" @click="showTapToPayEducation()">{{ t('How to take a payment', 'Cómo cobrar') }}</AppButton>
    </div>
  </div>
</template>
