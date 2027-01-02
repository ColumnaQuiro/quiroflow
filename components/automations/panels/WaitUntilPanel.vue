<script setup lang="ts">
import { WAIT_EVENTS, durationText, say, waitEventDef } from '~/utils/automationCatalog'
import { HINT, LABEL, LINE, ROWS, SECTION } from '~/utils/automationUi'
import { formsSentBefore } from '~/utils/automationTree'

// Wait until something happens -- they book, reply, pay, open or click the
// email, check in -- or until the limit passes. Two ways out, drawn as two
// paths on the canvas.

const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()
const config = computed(() => b.stepsById.value.get(props.stepId)!.config)
const ev = computed(() => waitEventDef(String(config.value.event ?? '')))
const set = (patch: Record<string, any>) => b.updateStepConfig(props.stepId, patch)
// A lead has no forms: they are sent to patients only.
const events = computed(() => WAIT_EVENTS.filter((w) => !(b.isLead.value && w.value === 'doc.completed')))

// Which form: the ones sent earlier in this automation come first, since
// that is what it is nearly always waiting for.
const sentForms = computed(() => formsSentBefore(b.draft.value.steps, props.stepId))
const formOptions = computed(() => [...b.docTemplates.value].sort((x, y) => Number(sentForms.value.includes(y.id)) - Number(sentForms.value.includes(x.id))))
function setEvent(event: string) {
  // Waiting for "a form" right after sending one means that one.
  if (event === 'doc.completed' && !config.value.doc_template_id && sentForms.value.length === 1) set({ event, doc_template_id: sentForms.value[0] })
  else set({ event, ...(event === 'doc.completed' ? {} : { doc_template_id: undefined }) })
}

// What each way out does, in words: the path that happened, and the limit.
const met = computed(() => (ev.value ? say(t, ev.value.met) : ''))
const limit = computed(() => durationText(t, Number(config.value.timeout_minutes) || 0))
const late = computed(() => (ev.value ? `${say(t, ev.value.timeoutPrefix)} ${limit.value}` : ''))
</script>

<template>
  <div class="flex flex-col gap-6">
    <label :class="LABEL">
      {{ t('Until', 'Hasta que') }}
      <UiSelect class="w-full min-w-0" :model-value="config.event" data-test="wait-event" @update:model-value="setEvent(String($event))">
        <option v-for="w in events" :key="w.value" :value="w.value">{{ say(t, w.label) }}</option>
      </UiSelect>
    </label>
    <label v-if="config.event === 'doc.completed'" :class="LABEL">
      <span class="flex items-center gap-1">
        {{ t('Which form', 'Qué formulario') }}
        <UiInfoTip :text="t('Only a copy sent after they entered this automation counts.', 'Solo cuenta una copia enviada después de que entrara en esta automatización.')" />
      </span>
      <UiSelect class="w-full min-w-0" :model-value="config.doc_template_id ?? ''" data-test="wait-doc" @update:model-value="set({ doc_template_id: String($event) || undefined })">
        <option value="">{{ t('Any form', 'Cualquier formulario') }}</option>
        <option v-for="d in formOptions" :key="d.id" :value="d.id">{{ d.title }}</option>
      </UiSelect>
    </label>
    <div :class="LABEL">
      {{ t('At most', 'Como mucho') }}
      <AutomationsDurationInput :model-value="Number(config.timeout_minutes) || 0" :label="t('At most', 'Como mucho')" test-id="wait-timeout" @update:model-value="set({ timeout_minutes: $event })" />
    </div>
    <div v-if="ev" class="flex flex-col gap-2.5">
      <span :class="SECTION">{{ t('Two ways out', 'Dos salidas') }}</span>
      <div :class="ROWS" data-test="wait-outlets">
        <div class="flex items-start gap-3 py-3">
          <svg class="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>
          <span class="flex flex-col gap-0.5">
            <span :class="LINE">{{ met }}</span>
            <span :class="HINT">{{ t(`Carries on by "${met}" as soon as it happens, without waiting any longer.`, `Sigue por «${met}» en cuanto pasa, sin esperar más.`) }}</span>
          </span>
        </div>
        <div class="flex items-start gap-3 py-3">
          <svg class="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          <span class="flex flex-col gap-0.5">
            <span :class="LINE">{{ late }}</span>
            <span :class="HINT">{{ t('Carries on by the other path. A last reminder or a notice to the team usually goes there.', 'Sigue por la otra salida. Ahí suele ir un último recordatorio o un aviso al equipo.') }}</span>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
