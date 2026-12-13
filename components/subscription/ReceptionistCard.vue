<script setup lang="ts">
import { RECEPTIONIST_INCLUDED_REPLIES, RECEPTIONIST_TRIAL_REPLIES, receptionistAllowanceLevel } from '~/utils/receptionistAllowance'

// The AI receptionist on the Subscription page is a billing fact and nothing
// else: why the account has it, and how many of the month's included replies
// are used. The owner asked for exactly that (13 Dec 2026, canvas
// 7LRj5WvayXZsdmqiTkTAr7) -- what it answered, the monthly ceiling and its
// report live on Growth > AI receptionist, not here.
//
// Shown only to an account that has it; adding it is the Add-ons tab's job.
// The bar turns amber near the allowance (receptionistAllowanceLevel), the
// one place colour says something on this page.
const props = defineProps<{
  includedBy: 'comped' | 'trial' | 'growth' | 'addon'
  /** This calendar month's replies; null until read. */
  replies: number | null
  /**
   * A trial that has bought nothing: its replies since the trial began, of
   * RECEPTIONIST_TRIAL_REPLIES (null until read). Undefined otherwise.
   */
  trialReplies?: number | null
}>()

const t = useT()
const { preference: lang } = useLang()

const onTrialAllowance = computed(() => props.trialReplies !== undefined)
const shown = computed(() => (onTrialAllowance.value ? (props.trialReplies ?? null) : props.replies))
const allowance = computed(() => (onTrialAllowance.value ? RECEPTIONIST_TRIAL_REPLIES : RECEPTIONIST_INCLUDED_REPLIES))
const percent = computed(() => (shown.value === null ? 0 : Math.min(100, (shown.value / allowance.value) * 100)))
const near = computed(() => shown.value !== null && (onTrialAllowance.value ? percent.value >= 90 : receptionistAllowanceLevel(shown.value) !== 'ok'))

const subtitle = computed(() => {
  if (props.includedBy === 'comped') return t('No charge', 'Sin cargo')
  if (props.includedBy === 'trial') return t('Free during the trial', 'Gratis durante la prueba')
  if (props.includedBy === 'growth') return t('Included in Growth', 'Incluida en Growth')
  return t('Add-on', 'Complemento')
})

// The count is the calendar month's (receptionist_replies_this_month), so it
// starts again on the 1st -- not on the billing date.
const renewsOn = computed(() => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth() + 1, 1).toLocaleDateString(uiLocaleTag(lang.value), { day: 'numeric', month: 'long' })
})
</script>

<template>
  <section class="flex flex-col gap-3.5 rounded-[16px] border border-line bg-surface px-6 py-[22px]" :aria-label="t('AI receptionist', 'Recepcionista IA')" data-cy="subscription-receptionist">
    <div class="flex items-baseline gap-3">
      <h3 class="flex-1 text-[16px] font-semibold text-ink-900">{{ t('AI receptionist', 'Recepcionista IA') }}</h3>
      <p class="text-[13px] text-ink-muted" data-cy="subscription-receptionist-state">{{ subtitle }}</p>
    </div>
    <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span class="text-[30px] font-semibold tracking-[-0.02em] tabular-nums text-ink-900" data-cy="subscription-receptionist-replies">{{ shown === null ? '—' : shown.toLocaleString('es-ES') }}</span>
      <span class="flex-1 text-[14px] text-ink-muted">
        {{ onTrialAllowance
          ? t(`of ${allowance} replies in the free trial`, `de ${allowance} respuestas en la prueba gratuita`)
          : t(`of ${allowance.toLocaleString('es-ES')} replies this month`, `de ${allowance.toLocaleString('es-ES')} respuestas este mes`) }}
      </span>
      <span v-if="!onTrialAllowance" class="text-[13px] text-ink-muted">{{ t(`renews on ${renewsOn}`, `se renueva el ${renewsOn}`) }}</span>
    </div>
    <div class="h-1.5 overflow-hidden rounded-[3px] bg-line-row" role="presentation">
      <div class="h-1.5 rounded-[3px]" :class="near ? 'bg-warning-accent' : 'bg-ink-900'" :style="{ width: `${percent}%` }" />
    </div>
  </section>
</template>
