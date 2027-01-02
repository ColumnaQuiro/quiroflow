<script setup lang="ts">
import { HINT, LINE, ROWS, SECTION } from '~/utils/automationUi'

// Give or take away a patient type. Giving one brings the exercises it has
// (Exercises › By type) and starts the automations that begin on it, as when
// someone on the team does it; taking one away ends what it brought.
const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()
const config = computed(() => b.stepsById.value.get(props.stepId)!.config)
const set = (patch: Record<string, any>) => b.updateStepConfig(props.stepId, patch)
const type = computed(() => (b.lookup.value.patientTypes ?? []).find((x) => x.id === config.value.type_id) ?? null)
const program = computed(() => (b.lookup.value.exercisePrograms ?? []).find((x) => x.id === type.value?.exercise_program_id)?.name)
const schedule = computed(() => (b.lookup.value.exerciseSchedules ?? []).find((x) => x.id === type.value?.exercise_schedule_id)?.name)
</script>

<template>
  <div class="flex flex-col gap-6">
    <AutomationsInlineRadios
      :model-value="config.mode === 'remove' ? 'remove' : 'add'"
      :label="t('What it does', 'Qué hace')"
      :options="[{ value: 'add', label: t('Give', 'Poner'), test: 'patient-type-add' }, { value: 'remove', label: t('Take away', 'Quitar'), test: 'patient-type-remove' }]"
      @update:model-value="set({ mode: $event })"
    />
    <div class="flex flex-col gap-2">
      <label :for="`type-${stepId}`" :class="SECTION">{{ t('Type', 'Tipo') }}</label>
      <div class="relative">
        <span v-if="type" class="pointer-events-none absolute left-3 top-1/2 z-10 h-2 w-2 -translate-y-1/2 rounded-full" :style="{ background: type.color ?? undefined }" aria-hidden="true" />
        <UiSelect :id="`type-${stepId}`" class="w-full min-w-0" :class="type ? 'pl-7' : ''" :model-value="config.type_id ?? ''" data-test="patient-type-select" @update:model-value="set({ type_id: String($event) || null })">
          <option value="">{{ t('Choose a type…', 'Elige un tipo…') }}</option>
          <option v-for="ty in b.lookup.value.patientTypes ?? []" :key="ty.id" :value="ty.id">{{ ty.name }}</option>
        </UiSelect>
      </div>
    </div>
    <div v-if="type" class="flex flex-col gap-1.5" data-test="patient-type-brings">
      <span :class="[SECTION, 'flex items-center gap-1']">
        {{ config.mode === 'remove' ? t('What the type brought', 'Lo que trajo el tipo') : t('With the type they get', 'Con el tipo recibe') }}
        <UiInfoTip :text="t('Chosen in Exercises › By type. It is the same whoever gives the type.', 'Se elige en Ejercicios › Por tipo. Es lo mismo lo ponga quien lo ponga.')" />
      </span>
      <div :class="[ROWS, 'border-t-0']">
        <div class="flex items-baseline justify-between gap-4 py-3"><span :class="LINE">{{ t('Programme', 'Programa') }}</span><span :class="HINT">{{ program ?? t('None', 'Ninguno') }}</span></div>
        <div class="flex items-baseline justify-between gap-4 py-3"><span :class="LINE">{{ t('Schedule by visit', 'Pauta por visita') }}</span><span :class="HINT">{{ schedule ?? t('None', 'Ninguna') }}</span></div>
      </div>
    </div>
    <p :class="HINT">
      {{ config.mode === 'remove'
        ? t('What the type brought ends; exercises added by hand stay.', 'Termina lo que trajo el tipo; los ejercicios añadidos a mano se quedan.')
        : t('What they already have is not repeated. Taking the type away ends what it brought.', 'Lo que ya tenga no se repite. Al quitarle el tipo, termina lo que trajo.') }}
    </p>
  </div>
</template>
