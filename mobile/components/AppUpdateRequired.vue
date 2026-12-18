<script setup lang="ts">
// Over everything, Face ID's lock included, when this copy of the app is
// older than the server allows (composables/useUpdateGate.ts). The only way
// on is the store.
import { Capacitor } from '@capacitor/core'

const t = useT()
const storeUrl = computed(() => (Capacitor.getPlatform() === 'ios' ? appStoreUrl() : playStoreUrl()) ?? undefined)
</script>

<template>
  <div
    v-if="updateRequired"
    class="fixed inset-0 z-[110] bg-surface-page flex flex-col items-center justify-center px-10 text-center"
    style="padding-top: env(safe-area-inset-top); padding-bottom: env(safe-area-inset-bottom)"
    role="dialog"
    aria-modal="true"
    data-cy="update-required"
  >
    <img src="/logo/quiroflow-app-icon.svg" alt="" class="h-16 w-16 rounded-[18px]" />
    <p class="mt-5 text-[19px] font-semibold tracking-tightTitle text-ink-900">{{ t('Update QuiroFlow', 'Actualiza QuiroFlow') }}</p>
    <p class="mt-1.5 max-w-xs text-[13.5px] text-ink-muted">
      {{ t('This version of the app no longer works. Install the new one to carry on; nothing you have is lost.', 'Esta versión de la app ya no funciona. Instala la nueva para seguir; no se pierde nada de lo tuyo.') }}
    </p>
    <AppButton v-if="storeUrl" variant="primary" class="mt-7 w-full max-w-xs" target="_blank" rel="noopener" :href="storeUrl" data-cy="update-required-store">
      {{ t('Update', 'Actualizar') }}
    </AppButton>
  </div>
</template>
