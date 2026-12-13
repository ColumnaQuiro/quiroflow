<script setup lang="ts">
// «Ejemplo» beside a sample patient's name (useSampleData), on every screen
// that names a patient: a patient the clinic created itself never carries it.
// Renders nothing for anyone else, so callers can drop it in unconditionally.
const props = defineProps<{ patientId: string | null | undefined }>()
const t = useT()
const sample = useSampleData()
onMounted(() => sample.ensure())
const shown = computed(() => sample.isSample(props.patientId))
</script>

<template>
  <span
    v-if="shown"
    data-cy="sample-mark"
    :title="t('Invented for trying QuiroFlow out: never contacted, and deleted with the sample data', 'Inventado para probar QuiroFlow: nunca se le contacta y se borra con los datos de ejemplo')"
    class="inline-flex shrink-0 items-center whitespace-nowrap rounded-[6px] border border-line px-1.5 text-[12px] font-normal leading-[18px] text-ink-muted"
  >{{ t('Sample', 'Ejemplo') }}</span>
</template>
