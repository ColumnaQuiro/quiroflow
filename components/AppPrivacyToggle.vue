<script setup lang="ts">
// The eye in the top bar: hides patients' names across the app
// (composables/useAppPrivacy), one press when somebody walks up to the desk.
const { privacy, togglePrivacy } = useAppPrivacy()
const t = useT()
</script>

<template>
  <button
    type="button"
    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl touch:h-11 touch:w-11"
    :class="privacy ? 'bg-brand-tint text-brand' : 'text-ink-500 hover:bg-surface-sidebarHover'"
    :aria-pressed="privacy"
    :title="privacy ? t('Show names', 'Mostrar nombres') : t('Privacy mode: hide names in the whole app', 'Modo privacidad: ocultar nombres en toda la aplicación')"
    :aria-label="t('Privacy mode', 'Modo privacidad')"
    data-cy="top-bar-privacy"
    @click="togglePrivacy"
  >
    <UiIconSwap :on="privacy">
      <template #off><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z" /></svg></template>
      <template #on><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.4 5.2A10 10 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-3 4.1M6.1 6.1A13 13 0 0 0 2 12c1 2.5 5 7 10 7a10 10 0 0 0 4-.8" /></svg></template>
    </UiIconSwap>
  </button>
</template>
