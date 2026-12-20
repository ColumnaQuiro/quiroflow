<script setup lang="ts">
// «Nueva automatización» from scratch: a name and what starts it, nothing
// more. «Crear» opens the flow with the trigger's panel open, where the rest
// is chosen. It replaced a four-step wizard (kind, when, flow, review) that
// asked on full pages what the canvas already shows.
//
// Nothing is saved here: the builder creates the automation, paused, on its
// first change, as it always has.

const emit = defineEmits<{ close: [] }>()
const t = useT()
const router = useRouter()

const name = ref('')
const start = ref<'event' | 'segment'>('event')
const input = ref<HTMLInputElement | null>(null)
onMounted(() => input.value?.focus())

function create() {
  const clean = name.value.trim()
  router.push({ path: '/automations/new', query: { start: start.value, ...(clean ? { name: clean } : {}) } })
  emit('close')
}

const OPTIONS = computed(() => [
  {
    value: 'event' as const,
    label: t('When something happens', 'Cuando pasa algo'),
    tip: t('A visit, a birthday, an unpaid invoice, a new lead…', 'Una cita, un cumpleaños, una factura sin pagar, un lead nuevo…'),
  },
  {
    value: 'segment' as const,
    label: t('To a segment of patients', 'A un segmento de pacientes'),
    tip: t('Patients who meet some conditions, looked for every day: 3 months without coming, a bono about to run out…', 'Pacientes que cumplen unas condiciones, buscados cada día: 3 meses sin venir, un bono a punto de acabarse…'),
  },
])
</script>

<template>
  <UiModal :title="t('New automation', 'Nueva automatización')" size="md" cy="new-dialog" @close="emit('close')">
    <form id="new-automation-form" class="flex flex-col gap-6" @submit.prevent="create">
      <label class="flex flex-col gap-1.5">
        <span class="text-[13px] text-ink-muted">{{ t('Name', 'Nombre') }}</span>
        <input
          ref="input"
          v-model="name"
          type="text"
          maxlength="120"
          :placeholder="t('Follow-up after the first visit', 'Seguimiento tras la primera visita')"
          class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 placeholder:text-ink-muted2 focus:border-ink-900 focus:outline-none"
          data-test="new-name"
        >
      </label>
      <fieldset class="flex flex-col">
        <legend class="mb-1 text-[13px] text-ink-muted">{{ t('When does it start?', '¿Cuándo empieza?') }}</legend>
        <label
          v-for="(o, i) in OPTIONS"
          :key="o.value"
          class="flex cursor-pointer items-center gap-3 py-3"
          :class="i > 0 ? 'border-t border-line-row' : ''"
        >
          <input v-model="start" type="radio" name="new-start" :value="o.value" class="h-4 w-4 accent-ink-900" :data-test="`new-start-${o.value}`">
          <span class="text-[14.5px] text-ink-900">{{ o.label }}</span>
          <span class="text-ink-muted" :data-tip="o.tip" tabindex="0" :aria-label="o.tip">
            <svg class="h-[15px] w-[15px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5 M12 8h.01" /></svg>
          </span>
        </label>
      </fieldset>
    </form>
    <template #footer>
      <UiBtn variant="ghost" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" type="submit" form="new-automation-form" data-test="new-create">{{ t('Create', 'Crear') }}</UiBtn>
    </template>
  </UiModal>
</template>
