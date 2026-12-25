<script setup lang="ts">
// In the thread, above the message that took it over: from here on a person
// answers, and the receptionist writes nothing.
const props = defineProps<{ at: string }>()
const t = useT()
const time = computed(() => new Date(props.at).toLocaleTimeString(regionalLocale(t('en-GB', 'es-ES')), { ...clockHourOptions(), minute: '2-digit' }))
</script>

<template>
  <p class="py-1.5 text-center text-[12px] text-ink-muted" data-cy="took-over-line">{{ t(`You answer since ${time}`, `Respondes tú desde las ${time}`) }}</p>
</template>
