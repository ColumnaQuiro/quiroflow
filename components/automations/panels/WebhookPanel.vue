<script setup lang="ts">
import { HINT, LABEL, LINE, ROWS, SECTION } from '~/utils/automationUi'

// Tell another program: what happened and whose record it was, POSTed to its
// address, signed when a key is set. Not called at all in test mode.

const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()
const config = computed(() => b.stepsById.value.get(props.stepId)!.config)
const set = (patch: Record<string, any>) => b.updateStepConfig(props.stepId, patch)
</script>

<template>
  <div class="flex flex-col gap-6">
    <label :class="LABEL">
      <span class="flex items-center gap-1">
        {{ t('Web address', 'Dirección web') }}
        <UiInfoTip :text="t('The other program gives it to you: Zapier, Make, n8n or your own. They call it a webhook.', 'Te la da el otro programa: Zapier, Make, n8n o el tuyo. Ellos la llaman «webhook».')" />
      </span>
      <UiInput type="url" class="w-full min-w-0" :model-value="config.url ?? ''" placeholder="https://hooks.zapier.com/…" data-test="webhook-url" @update:model-value="set({ url: String($event).trim() })" />
    </label>
    <label :class="LABEL">
      <span class="flex items-center gap-1">
        {{ t('Signing key (optional)', 'Clave de firma (opcional)') }}
        <UiInfoTip :text="t('Lets the other program check that the notice really comes from QuiroFlow.', 'Permite al otro programa comprobar que el aviso viene de verdad de QuiroFlow.')" />
      </span>
      <UiInput class="w-full min-w-0" :model-value="config.secret ?? ''" autocomplete="off" :placeholder="t('No key', 'Sin clave')" @update:model-value="set({ secret: String($event).trim() || null })" />
    </label>
    <div class="flex flex-col gap-1.5">
      <span :class="SECTION">{{ t('What is sent', 'Qué se envía') }}</span>
      <div :class="[ROWS, 'border-t-0']">
        <!-- Ids, not the person's details: that is what the payload carries. -->
        <div class="flex items-baseline justify-between gap-4 py-3"><span :class="LINE">{{ t('Whose', 'De quién') }}</span><span :class="HINT">{{ t('The number of their record, no personal details', 'El número de su ficha, sin datos personales') }}</span></div>
        <div class="flex items-baseline justify-between gap-4 py-3"><span :class="LINE">{{ t('What happened', 'De lo que ha pasado') }}</span><span :class="HINT">{{ t('What it was and when', 'Qué fue y cuándo') }}</span></div>
      </div>
    </div>
    <p :class="HINT">{{ t('Sending a test does not notify the other program.', 'Al enviar una prueba no se avisa al otro programa.') }}</p>
  </div>
</template>
