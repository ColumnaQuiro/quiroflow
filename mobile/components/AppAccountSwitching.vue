<script setup lang="ts">
// Changing login loads the app again (useSavedLogins). This covers it with the
// photo just picked, so the clinic being left never sits on screen under the
// other one's name. A notification tap has its own (AppPushSwitching.vue).
const t = useT()
</script>

<template>
  <Transition enter-active-class="transition-opacity duration-200" enter-from-class="opacity-0">
    <div v-if="switchingAccount" class="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-surface px-10 text-center" role="status" aria-live="polite" data-cy="account-switching">
      <span class="flex h-[84px] w-[84px]"><AccountPhoto :account="switchingAccount" class="text-[26px]" /></span>
      <p class="mt-6 text-[20px] font-medium text-ink-900">{{ t(`Switching to ${switchingAccount.label}`, `Cambiando a ${switchingAccount.label}`) }}</p>
    </div>
  </Transition>
</template>
