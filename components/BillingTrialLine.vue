<script setup lang="ts">
import { uiLocaleTag } from '~/utils/uiLanguage'

// The free trial while it still has days, as a line in the top bar rather
// than a bar of its own (approved 12 Dec 2026, «Alta y onboarding» canvas):
// grey, with the day it ends and an "Add a card" link, beside the icons.
// It takes no row, so there is nothing to put away. In the last three days
// it turns ink with a (!) in front -- still no orange.
//
// The trial's end, the grace week, read-only and a failed payment are
// BillingBanner's, above every screen; this shows only while none of those
// apply. Same audience as the bar it replaces: everyone on the account, and
// the link goes to Subscription for everyone.
//
// Narrower screens keep the count and the link: the date goes below xl, and
// on a phone only the number of days is left beside the link.
const store = useAccountStore()
const t = useT()
const { preference } = useLang()

const daysLeft = computed(() => store.trialDaysLeft)
const show = computed(
  () => daysLeft.value !== null && store.trialAwaitingCard && store.subscriptionStatus !== 'past_due' && !store.isReadOnly && !store.trialEnded,
)
const urgent = computed(() => (daysLeft.value ?? 0) <= 3)
// "27 de diciembre" / "27 December": the year adds nothing to a date weeks away.
const endsOn = computed(() =>
  store.trialEndsAt ? new Date(store.trialEndsAt).toLocaleDateString(uiLocaleTag(preference.value), { day: 'numeric', month: 'long' }) : '',
)

const medium = computed(() => {
  const n = daysLeft.value ?? 0
  return n === 1 ? t('1 day left in your trial', 'Queda 1 día de prueba') : t(`${n} days left in your trial`, `Quedan ${n} días de prueba`)
})
const full = computed(() => {
  const n = daysLeft.value ?? 0
  return endsOn.value ? t(`Free trial until ${endsOn.value} · ${n} days left`, `Prueba gratuita hasta el ${endsOn.value} · quedan ${n} días`) : medium.value
})
const short = computed(() => {
  const n = daysLeft.value ?? 0
  return n === 1 ? t('1 day', '1 día') : t(`${n} days`, `${n} días`)
})
</script>

<template>
  <div v-if="show" class="flex min-w-0 shrink-0 items-center text-[13.5px]" data-cy="trial-banner" :title="full">
    <svg
      v-if="urgent"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="mr-1.5 shrink-0 text-ink-900"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5M12 16.5h.01" />
    </svg>
    <span class="whitespace-nowrap" :class="urgent ? 'text-ink-900' : 'text-ink-muted'" data-cy="trial-banner-text">
      <span class="sm:hidden">{{ short }}</span>
      <span class="hidden sm:inline" :class="{ 'xl:hidden': !urgent }">{{ medium }}</span>
      <span v-if="!urgent" class="hidden xl:inline">{{ full }}</span>
    </span>
    <NuxtLink
      to="/subscription"
      class="ml-1.5 mr-1 whitespace-nowrap text-ink-900 underline sm:ml-2 sm:mr-2.5 decoration-line-control underline-offset-[3px] hover:decoration-ink-900 touch:inline-flex touch:h-11 touch:items-center"
    >
      {{ t('Add a card', 'Añadir tarjeta') }}
    </NuxtLink>
    <span class="mr-1.5 hidden h-[18px] w-px bg-line lg:block" aria-hidden="true" />
  </div>
</template>
