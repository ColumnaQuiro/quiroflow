<script setup lang="ts">
// Selling a bono at a visit: whether the visit is its first session (as it
// always was) or is charged apart, leaving the bono whole. Off, the three
// figures of what is charged.
defineProps<{ visitName: string; visitCents: number; bonoName: string; bonoCents: number; disabled?: boolean }>()
const usesSession = defineModel<boolean>({ required: true })
const t = useT()
const id = useId()
</script>

<template>
  <div class="flex flex-col gap-1.5" data-cy="checkout-bono-apart">
    <div class="flex min-h-[36px] items-center justify-between gap-3 touch:min-h-[44px]">
      <span :id="id" class="text-[13px] text-ink-700">{{ t('This visit uses one session', 'Esta visita gasta una sesión') }}</span>
      <UiSwitch v-model="usesSession" tone="ink" :disabled="disabled" :aria-labelledby="id" data-cy="checkout-bono-uses-session" />
    </div>
    <dl v-if="!usesSession" class="flex flex-col gap-1 border-t border-line-row pt-2 text-[13px] text-ink-700" data-cy="checkout-bono-lines">
      <div class="flex justify-between gap-3"><dt class="min-w-0 truncate">{{ visitName }}</dt><dd class="tabular-nums">{{ formatMoney(visitCents) }}</dd></div>
      <div class="flex justify-between gap-3"><dt class="min-w-0 truncate">{{ bonoName }}</dt><dd class="tabular-nums">{{ formatMoney(bonoCents) }}</dd></div>
      <div class="flex justify-between gap-3 border-t border-line-row pt-1.5 text-ink-900"><dt>{{ t('Total', 'Total') }}</dt><dd class="font-semibold tabular-nums">{{ formatMoney(visitCents + bonoCents) }}</dd></div>
    </dl>
  </div>
</template>
