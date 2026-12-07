<script setup lang="ts">
// On the Overview: suggestions are waiting under What it knows. The tab's
// count says so too, but the Overview is where a clinic lands.
defineProps<{ count: number; personaName: string }>()
defineEmits<{ review: [] }>()
const t = useT()
</script>

<template>
  <!-- A warning is one line: an ink (!), what it is, and its action. -->
  <p class="flex items-start gap-2 text-[13px] leading-[1.45] text-ink-900" data-test="suggestions-notice">
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="mt-px shrink-0"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
    <span>
      {{ count === 1 ? t(`1 improvement for ${personaName}`, `1 mejora para ${personaName}`) : t(`${count} improvements for ${personaName}`, `${count} mejoras para ${personaName}`) }}<span class="text-ink-muted">: {{ t('things it could not answer this week and your team could', 'cosas que no supo contestar esta semana y tu equipo sí') }}</span>
      · <button type="button" class="underline decoration-line-control underline-offset-[3px]" data-test="suggestions-notice-review" @click="$emit('review')">{{ t('Review', 'Revisar') }}</button>
    </span>
  </p>
</template>
