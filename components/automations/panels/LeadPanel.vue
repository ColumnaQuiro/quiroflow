<script setup lang="ts">
import { LEAD_STAGE_OPTIONS, say } from '~/utils/automationCatalog'
import { HINT, LABEL, WARN } from '~/utils/automationUi'

// The two lead steps (Growth): move the lead to a stage, or assign it to
// someone on the team. Only in lead automations.

const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()
const step = computed(() => b.stepsById.value.get(props.stepId)!)
const set = (patch: Record<string, any>) => b.updateStepConfig(props.stepId, patch)
</script>

<template>
  <div class="flex flex-col gap-6">
    <p v-if="!b.hasGrowth.value" :class="WARN">{{ t('The clinic no longer has Growth, so this step does nothing.', 'La clínica ya no tiene Growth, así que este paso no hace nada.') }}</p>
    <div v-if="step.action_type === 'lead_stage'" class="flex flex-col gap-2">
      <label :class="LABEL">
        {{ t('New stage', 'Nueva etapa') }}
        <UiSelect class="w-full min-w-0" :model-value="step.config.stage" :disabled="!b.hasGrowth.value" data-test="lead-stage" @update:model-value="set({ stage: String($event) })">
          <option v-for="s in LEAD_STAGE_OPTIONS" :key="s.value" :value="s.value">{{ say(t, s.label) }}</option>
        </UiSelect>
      </label>
      <p :class="HINT">{{ t('Moving a lead to "Lost" or "Patient" ends its journey.', 'Pasar a «Perdido» o «Paciente» termina su recorrido.') }}</p>
    </div>
    <label :class="LABEL">
      {{ t('Who takes care of it', 'Quién lo lleva') }}
      <UiSelect class="w-full min-w-0" :model-value="step.config.team_member_id ?? ''" :disabled="!b.hasGrowth.value" data-test="lead-assign" @update:model-value="set({ team_member_id: String($event) || null })">
        <option value="" :disabled="step.action_type === 'lead_assign'">{{ step.action_type === 'lead_assign' ? t('Choose…', 'Elige…') : t('Leave as it is', 'Sin cambiar') }}</option>
        <option v-for="m in b.lookup.value.members" :key="m.id" :value="m.id">{{ m.full_name }}</option>
      </UiSelect>
    </label>
  </div>
</template>
