<script setup lang="ts">
// The help assistant in the web's top bar: opens and closes the side panel.
const { open, unread, show, hide } = useHelp()
const t = useT()
</script>

<template>
  <!-- ui-primitives-ok: one of the top bar's icons, tinted while open -->
  <button
    type="button"
    data-cy="top-bar-help"
    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl touch:h-11 touch:w-11"
    :class="open ? 'bg-brand-tint text-brand' : 'text-ink-700 hover:bg-surface-sidebarHover'"
    :title="t('Help', 'Ayuda')"
    :aria-label="unread ? t('Help: the QuiroFlow team has answered', 'Ayuda: ha respondido el equipo de QuiroFlow') : t('Help', 'Ayuda')"
    :aria-expanded="open"
    @click="open ? hide() : show()"
  >
    <HelpMark :unread="unread" />
  </button>
</template>
