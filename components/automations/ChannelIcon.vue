<script setup lang="ts">
// What an automation's steps do, as one grey icon each: the list's «Canales»
// column (canvas «Automatizaciones · propuesta», row 1, 19 Dec 2026). Grey,
// never coloured: the owner kept them quiet on purpose.
const props = defineProps<{ type: string; size?: number }>()
const t = useT()

const ICONS: Record<string, { label: [string, string]; d: string }> = {
  whatsapp_template: {
    label: ['WhatsApp', 'WhatsApp'],
    d: 'M7.9 20A9 9 0 1 0 4 16.1L2 22z M9.5 9.5c0 2.8 2.2 5 5 5l.9-1.2-1.6-.9-.7.6a3.6 3.6 0 0 1-2.1-2.1l.6-.7-.9-1.6z',
  },
  email: { label: ['Email', 'Email'], d: 'M3 6.5A1.5 1.5 0 0 1 4.5 5h15A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z M3.5 6.5l8.5 6 8.5-6' },
  notify: { label: ['Notify the team', 'Aviso al equipo'], d: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9 M10.3 21a1.94 1.94 0 0 0 3.4 0' },
  tag: { label: ['Tag', 'Etiqueta'], d: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z M7.5 7.5h.01' },
  webhook: { label: ['Webhook', 'Webhook'], d: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7 M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7' },
  lead_stage: { label: ['Lead stage', 'Etapa del lead'], d: 'M4 5h16l-6 7.5V19l-4 2v-8.5z' },
  assign_exercises: { label: ['Exercises', 'Ejercicios'], d: 'M6.5 6.5v11M17.5 6.5v11M3 9v6M21 9v6M6.5 12h11' },
  patient_type: { label: ['Patient type', 'Tipo de paciente'], d: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21a8 8 0 0 1 16 0' },
}

const icon = computed(() => ICONS[props.type] ?? null)
const label = computed(() => (icon.value ? t(icon.value.label[0], icon.value.label[1]) : ''))
</script>

<template>
  <span v-if="icon" class="inline-flex text-ink-600" :data-tip="label">
    <svg :width="size ?? 17" :height="size ?? 17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path :d="icon.d" />
    </svg>
    <span class="sr-only">{{ label }}</span>
  </span>
</template>
