<script setup lang="ts">
import { blankScheduleItem, nextDraftStep, MAX_SCHEDULE_STEPS, MAX_STEP_ITEMS, type DraftScheduleStep } from '../../utils/exerciseSchedule'
import type { ExerciseProgram } from '../../composables/useExercisePrograms'
import type { PickableExercise } from '../../utils/exerciseLibrary'

// The steps of an exercise schedule, as an editor: each one "from visit N",
// with an optional name ("Semana 2", "Mantenimiento"), its exercises and
// their dose, and whether it adds to the exercises before it or replaces
// them. Used for a clinic's template (ExercisesSchedulePanel) and for one
// patient's copy (ExercisesPatientSchedule), where a step already given is
// shown but no longer edited: changing it would change nothing they have.
const steps = defineModel<DraftScheduleStep[]>({ required: true })
const props = defineProps<{
  /** What can be picked, and the pictures of what a step holds. Archived ones are shown, not offered. */
  exercises: PickableExercise[]
  /** Names of anything a step holds that is not in `exercises`. */
  names?: Record<string, string>
  programs?: ExerciseProgram[]
}>()

const t = useT()
const byId = computed(() => new Map(props.exercises.map((e) => [e.id, e])))
const exerciseOf = (id: string): PickableExercise => byId.value.get(id) ?? { id, name: props.names?.[id] ?? '?' }

function addExercise(step: DraftScheduleStep, id: string) {
  if (step.items.length < MAX_STEP_ITEMS && !step.items.some((i) => i.exercise_id === id)) step.items.push({ ...blankScheduleItem(), exercise_id: id })
}
/** A programme's exercises and doses added to a step (any it already has are left). */
function addProgram(step: DraftScheduleStep, programId: string) {
  for (const i of props.programs?.find((x) => x.id === programId)?.exercise_program_items ?? []) {
    if (step.items.some((x) => x.exercise_id === i.exercise_id) || step.items.length >= MAX_STEP_ITEMS) continue
    step.items.push({ exercise_id: i.exercise_id, sets: i.sets ? String(i.sets) : '', reps: i.reps ?? '', frequency: i.frequency ?? '', notes: i.notes ?? '', progressive: !!i.progressive })
  }
}
const fieldId = useId()
</script>

<template>
  <div data-cy="schedule-steps">
    <section v-for="(step, sIdx) in steps" :key="step.id" class="border-b border-line pb-1 pt-4" data-cy="schedule-step">
      <template v-if="step.applied_at">
        <div class="flex items-baseline justify-between gap-3 text-[13px]">
          <p class="min-w-0 text-ink-900">
            {{ t(`From visit ${step.from_visit}`, `Desde la visita ${step.from_visit}`) }}<span v-if="step.label" class="text-ink-muted"> · {{ step.label }}</span>
          </p>
          <span class="shrink-0 text-ink-muted">✓ {{ t('Given', 'Ya dado') }}</span>
        </div>
        <p class="pb-3 pt-1 text-[12.5px] text-ink-muted">{{ step.items.map((i) => exerciseOf(i.exercise_id).name).join(' · ') }}</p>
      </template>

      <template v-else>
        <div class="flex items-center gap-2.5 text-[13px]">
          <label :for="`${fieldId}-v-${sIdx}`" class="shrink-0 text-ink-muted">{{ t('From visit', 'Desde la visita') }}</label>
          <UiInput :id="`${fieldId}-v-${sIdx}`" v-model="step.from_visit" size="sm" inputmode="numeric" class="w-12 shrink-0 text-center" data-cy="schedule-step-visit" />
          <UiInput v-model="step.label" size="sm" maxlength="40" class="w-full min-w-0 max-w-[220px]" :placeholder="t('Name, e.g. Relief', 'Nombre, p. ej. Alivio')" :aria-label="t('Name of the step', 'Nombre del paso')" data-cy="schedule-step-label" />
          <UiMenu class="ml-auto" :label="t(`More for step ${sIdx + 1}`, `Más del paso ${sIdx + 1}`)" :items="[{ label: t('Remove this step', 'Quitar este paso'), action: () => void steps.splice(sIdx, 1), danger: true, cy: 'schedule-step-remove' }]" cy="schedule-step-menu" />
        </div>
        <label v-if="sIdx > 0" class="flex items-center gap-2 pt-2.5 text-[13px] text-ink-900">
          <UiSwitch v-model="step.keep_previous" tone="ink" size="sm" data-cy="schedule-step-keep" />
          {{ t('Keeps the exercises of the step before', 'Mantiene los ejercicios del paso anterior') }}
        </label>
        <ul class="pt-1">
          <ExercisesDoseRow v-for="(item, iIdx) in step.items" :key="item.exercise_id" v-model:item="step.items[iIdx]!" :exercise="exerciseOf(item.exercise_id)" cy="schedule-item" @remove="step.items.splice(iIdx, 1)" />
        </ul>
        <ExercisesAddPicker v-if="step.items.length < MAX_STEP_ITEMS" :exercises="exercises" :taken="step.items.map((i) => i.exercise_id)" :programs="programs" cy="schedule-item" @pick="addExercise(step, $event)" @program="addProgram(step, $event)" />
      </template>
    </section>
    <UiBtn v-if="steps.length < MAX_SCHEDULE_STEPS" variant="link" tone="ink" class="mt-3 !no-underline" data-cy="schedule-step-add" @click="steps.push(nextDraftStep(steps))"><span aria-hidden="true">+</span> {{ t('Add step', 'Añadir paso') }}</UiBtn>
  </div>
</template>
