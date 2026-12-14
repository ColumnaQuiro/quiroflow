<script setup lang="ts">
// Screen 2 of the multi-account notifications canvas: a tap on a notification
// for another login kept on this phone changes to it (usePushNotifications),
// which reloads the app. This covers the moment in between, so the clinic
// being left does not sit on screen as if nothing were happening.
const t = useT()
</script>

<template>
  <div
    v-if="pushSwitchingTo"
    class="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-surface px-10 text-center"
    role="status"
    aria-live="polite"
    data-cy="push-switching"
  >
    <span class="flex h-14 w-14 items-center justify-center rounded-[15px] bg-ink-900 text-[22px] font-semibold text-surface">{{ pushSwitchingTo.charAt(0).toUpperCase() }}</span>
    <p class="mt-6 text-[20px] font-medium text-ink-900">{{ t(`Switching to ${pushSwitchingTo}`, `Cambiando a ${pushSwitchingTo}`) }}</p>
    <p class="mt-1.5 text-[14px] text-ink-muted">{{ t('Opening the notification', 'Abriendo el aviso') }}</p>
    <IosActivityIndicator spinning class="mt-7" />
  </div>
</template>
