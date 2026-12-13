<script setup lang="ts">
// The plan, its price and what it covers, in one card («lujo y simplicidad»,
// proposal C). The seats and clinics used to be a card of their own under
// this one ("What the plan covers"); they are two black bars here now, so the
// card answers "what do I have, and how full is it" at a glance.
//
// The page works out every string: this card only lays them out, so the
// trial, the grace week, read-only and a complimentary account are the same
// card with different words in it.
export interface PlanMeter {
  key: string
  label: string
  /** Grey text at the right of the label: "1 extra · 19 €", "Otra, con Clinic". */
  aside?: string | null
  /** 0-100, or null for no bar (no limit). */
  percent: number | null
  /** The line under the bar: "3 de 5 plazas". */
  foot: string
}

defineProps<{
  planName: string
  subtitle: string
  amountLabel: string
  amount: string
  amountNote?: string | null
  meters: PlanMeter[]
  /** Marks the subtitle as the trial's "the plan follows your team" note. */
  followsTeam?: boolean
}>()

const t = useT()
</script>

<template>
  <section class="rounded-[16px] border border-line bg-surface px-5 pb-[22px] pt-6 sm:px-7 sm:pt-7" data-cy="subscription-plan">
    <div class="flex flex-wrap items-start gap-6">
      <div class="flex min-w-[220px] flex-1 flex-col gap-1">
        <p class="text-[13px] text-ink-muted">{{ t('Your plan', 'Tu plan') }}</p>
        <h2 class="text-[30px] font-semibold leading-none tracking-[-0.02em] text-ink-900" data-cy="plan-name">{{ planName }}</h2>
        <p class="text-[14px] text-ink-muted" :data-cy="followsTeam ? 'plan-follows-team' : undefined">{{ subtitle }}</p>
      </div>
      <div class="flex flex-col items-end gap-1">
        <p class="text-[13px] text-ink-muted">{{ amountLabel }}</p>
        <p class="text-[30px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink-900" data-cy="plan-amount">{{ amount }}</p>
        <p v-if="amountNote" class="text-[14px] text-ink-muted">{{ amountNote }}</p>
      </div>
    </div>
    <div v-if="meters.length" class="mt-2.5 flex flex-wrap">
      <div v-for="m in meters" :key="m.key" class="flex min-w-[200px] flex-1 flex-col gap-2 pr-6 pt-4" :data-cy="`plan-meter-${m.key}`">
        <div class="flex items-center gap-2 text-[14px] text-ink-900">
          <span class="flex-1">{{ m.label }}</span>
          <span v-if="m.aside" class="text-[13px] text-ink-muted">{{ m.aside }}</span>
        </div>
        <div class="h-1.5 overflow-hidden rounded-[3px] bg-line-row" role="presentation">
          <div v-if="m.percent !== null" class="h-1.5 rounded-[3px] bg-ink-900" :style="{ width: `${m.percent}%` }" />
        </div>
        <span class="text-[13px] text-ink-muted">{{ m.foot }}</span>
      </div>
    </div>
  </section>
</template>
