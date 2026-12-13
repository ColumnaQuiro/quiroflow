<script setup lang="ts">
// The card QuiroFlow charges, drawn as a card: graphite whatever the brand,
// so it reads as "your card" rather than as a logo (proposal C). Decorative
// -- the payment card around it says the same in words for screen readers.
// A Link or SEPA method has no card number; it shows its name instead.
const props = defineProps<{
  card: { brand: string; last4: string | null; expMonth: number | null; expYear: number | null }
  holder: string | null
}>()

const brand = computed(() => (props.card.brand.toLowerCase() === 'visa' ? 'VISA' : props.card.brand.charAt(0).toUpperCase() + props.card.brand.slice(1)))
const expiry = computed(() => (props.card.expMonth && props.card.expYear ? `${String(props.card.expMonth).padStart(2, '0')}/${String(props.card.expYear).slice(-2)}` : null))
</script>

<template>
  <div
    aria-hidden="true"
    class="flex aspect-[1.6] w-full max-w-[236px] flex-col justify-between rounded-[14px] px-[18px] py-4 text-white shadow-[0_10px_24px_-14px_rgba(21,23,30,0.5)]"
    style="background: linear-gradient(135deg, #15171e 0%, #2b2e38 60%, #3f434f 100%)"
  >
    <div class="flex items-center justify-between">
      <span class="h-[22px] w-[30px] rounded-[5px]" style="background: linear-gradient(135deg, #e8e9ed, #b8bbc4)" />
      <span class="text-[15px] font-semibold italic tracking-[0.02em]">{{ brand }}</span>
    </div>
    <div class="flex flex-col gap-1.5">
      <span class="text-[15px] tracking-[0.14em] tabular-nums">{{ card.last4 ? `···· ···· ···· ${card.last4}` : brand }}</span>
      <span class="flex justify-between gap-3 text-[12px] opacity-80">
        <span class="truncate">{{ holder ?? '' }}</span>
        <span v-if="expiry" class="tabular-nums">{{ expiry }}</span>
      </span>
    </div>
  </div>
</template>
