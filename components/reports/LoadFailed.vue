<script setup lang="ts">
// A report whose data could not be read: it says so and offers to try again,
// in place of the figures. Zeros would read as "nothing happened", and the
// skeletons these pages used to leave on screen never ended.
defineEmits<{ retry: [] }>()
const t = useT()
</script>

<template>
  <p class="mt-4 rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text" role="alert" data-cy="report-failed">
    {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
    <UiBtn variant="link" tone="inherit" class="ml-1" @click="$emit('retry')">{{ t('Try again', 'Reintentar') }}</UiBtn>
  </p>
</template>
