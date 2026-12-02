<script setup lang="ts">
// On the Overview: suggestions are waiting under What it knows. The tab's
// count says so too, but the Overview is where a clinic lands.
defineProps<{ count: number; personaName: string }>()
defineEmits<{ review: [] }>()
const t = useT()
</script>

<template>
  <section class="flex items-center gap-3 rounded-card border border-brand-tintBorder bg-surface p-4 shadow-card" data-test="suggestions-notice">
    <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl bg-brand-tint text-brand" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.9V16h5v-.2c0-.8.4-1.5 1-1.9A6 6 0 0 0 12 3z" /></svg>
    </span>
    <div class="flex min-w-0 flex-1 flex-col">
      <span class="text-[12.5px] font-semibold text-ink-900">
        {{ count === 1 ? t(`1 improvement for ${personaName}`, `1 mejora para ${personaName}`) : t(`${count} improvements for ${personaName}`, `${count} mejoras para ${personaName}`) }}
      </span>
      <span class="text-[11.5px] text-ink-muted">
        {{ t(
          `Things ${personaName} could not answer this week and your team could. Approve them and next time ${personaName} answers.`,
          `Cosas que ${personaName} no supo contestar esta semana y tu equipo sí. Si las apruebas, la próxima vez contesta ${personaName}.`,
        ) }}
      </span>
    </div>
    <UiBtn variant="primary" size="sm" class="shrink-0" data-test="suggestions-notice-review" @click="$emit('review')">{{ t('Review', 'Revisar') }}</UiBtn>
  </section>
</template>
