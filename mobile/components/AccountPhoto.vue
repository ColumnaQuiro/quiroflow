<script setup lang="ts">
import type { PileAccount } from './AccountPile.vue'

// One account's photo, or its initials: as big as whatever holds it.
const props = defineProps<{ account: Pick<PileAccount, 'initials' | 'photo' | 'tone' | 'dim'> }>()
const failed = ref(false)
watch(() => props.account.photo, () => (failed.value = false))
</script>

<template>
  <span
    class="flex h-full w-full items-center justify-center overflow-hidden rounded-full font-medium"
    :class="[account.tone === 'family' ? 'bg-info-bg text-info-text' : 'bg-chip-bg text-ink-700', account.dim ? 'opacity-50 grayscale' : '']"
  >
    <img v-if="account.photo && !failed" :src="account.photo" alt="" class="h-full w-full object-cover" @error="failed = true" />
    <template v-else>{{ account.initials || '·' }}</template>
  </span>
</template>
