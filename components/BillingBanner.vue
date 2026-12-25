<script setup lang="ts">
import { uiLocaleTag } from '~/utils/uiLanguage'

// The strip above every staff screen when the account has to act on billing.
// Three states, most urgent first:
//
//   * a failed payment;
//   * read-only -- an ended trial past its grace week, or a cancelled plan:
//     every screen still opens, nothing can be changed;
//   * the grace week -- the trial has ended, everything still works, and the
//     date it turns read-only is right there.
//
// None of them can be put away: each is what costs the clinic its diary if
// missed. A trial that still has days left is a grey line in the top bar
// instead (BillingTrialLine).
//
// White, with a hairline under it (approved 12 Dec 2026, «Alta y onboarding»
// canvas): an ink (!) for the grace week, and red only as a dot, only where
// the account no longer lets the clinic work -- read-only and a failed payment.
const store = useAccountStore()
const t = useT()
const { preference } = useLang()
const isPastDue = computed(() => store.subscriptionStatus === 'past_due')
const { loading: loadingPortal, error: portalError, openPortal } = useBillingPortal()

// Offered beside the button rather than navigated to behind it: this used to
// be where a failed portal call silently sent the browser, which is how
// "Update payment method" came to open a mail client instead of Stripe.
const upgradeHref = computed(() => {
  const subject = encodeURIComponent(`Upgrade my QuiroFlow plan -- ${store.accountName}`)
  return `mailto:hola@quiroflow.com?subject=${subject}`
})

// "10 de diciembre" / "10 December", in the reader's language: the two dates
// are a week apart, so the year adds nothing.
function dayMonth(iso: string | Date) {
  return new Date(iso).toLocaleDateString(uiLocaleTag(preference.value), { day: 'numeric', month: 'long' })
}
const trialEndsOn = computed(() => (store.trialEndsAt ? dayMonth(store.trialEndsAt) : ''))
const graceEndsOn = computed(() => (store.graceEndsAt ? dayMonth(store.graceEndsAt) : ''))

const strip = 'flex min-h-10 flex-wrap items-center justify-center gap-x-2.5 gap-y-1 border-b border-line bg-surface px-5 py-2 text-center text-[14px] text-ink-900 touch:min-h-11'
const link = 'whitespace-nowrap text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900 disabled:opacity-60'
</script>

<template>
  <div v-if="isPastDue" :class="strip" data-cy="past-due-banner">
    <span class="inline-flex items-center gap-2">
      <span class="h-2 w-2 shrink-0 rounded-full bg-danger-text" aria-hidden="true" />
      <span>{{ t('Your last payment failed. Update your card to avoid losing access.', 'El último pago ha fallado. Actualiza la tarjeta para no perder el acceso.') }}</span>
    </span>
    <UiBtn variant="link" tone="ink" inline :disabled="loadingPortal" @click="openPortal()" class="whitespace-nowrap">
      {{ loadingPortal ? t('Opening…', 'Abriendo…') : t('Update card', 'Actualizar tarjeta') }}
    </UiBtn>
    <a v-if="portalError" :href="upgradeHref" :class="link">{{ t('Email us', 'Escríbenos') }}</a>
  </div>

  <div v-else-if="store.isReadOnly" :class="strip" data-cy="read-only-banner">
    <span class="inline-flex items-center gap-2">
      <span class="h-2 w-2 shrink-0 rounded-full bg-danger-text" aria-hidden="true" />
      <span>{{ t('Read-only: you can see and export everything, but not create or change anything.', 'Solo lectura: puedes ver y exportar todo, pero no crear ni cambiar nada.') }}</span>
    </span>
    <NuxtLink v-if="store.isOwner" to="/subscription" :class="link">{{ t('Add a card', 'Añadir tarjeta') }}</NuxtLink>
    <span v-else class="text-ink-muted">{{ t('Ask the account owner to add a card.', 'Pide a la persona titular que añada una tarjeta.') }}</span>
  </div>

  <div v-else-if="store.trialEnded" :class="strip" data-cy="grace-banner">
    <span class="inline-flex items-center gap-2">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-900" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5h.01" />
      </svg>
      <span v-if="store.isOwner">
        {{
          t(
            `Your trial ended on ${trialEndsOn}. Everything works until ${graceEndsOn}; after that, read-only.`,
            `Tu prueba terminó el ${trialEndsOn}. Todo funciona hasta el ${graceEndsOn}; después, solo lectura.`,
          )
        }}
      </span>
      <span v-else>{{ t(`Your trial ended on ${trialEndsOn}. Let the account owner know.`, `Tu prueba terminó el ${trialEndsOn}. Avisa a la persona titular de la cuenta.`) }}</span>
    </span>
    <NuxtLink v-if="store.isOwner" to="/subscription" :class="link">{{ t('Add a card', 'Añadir tarjeta') }}</NuxtLink>
  </div>
</template>
