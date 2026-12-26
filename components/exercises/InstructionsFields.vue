<script setup lang="ts">
import type { ExerciseInstructionsDraft } from '../../utils/exerciseInstructions'

// The note and the dose of an exercise a patient already has, to change
// after it was given ("hazlo de pie, no a cuatro patas"). Only the fields:
// the record's list (ExercisesStaff) puts Save and Cancel under them, Mi
// Día's chips (PractitionerVisitExercises) put them in a dialog. Saving
// keeps the week's ticks and tells the patient (useStaffExercises.update).
const draft = defineModel<ExerciseInstructionsDraft>({ required: true })
const t = useT()
</script>

<template>
  <div class="space-y-2" data-cy="exercise-edit-fields">
    <UiTextarea
      v-model="draft.notes"
      rows="2"
      class="w-full h-auto"
      :placeholder="t('Note for the patient (optional)', 'Nota para el paciente (opcional)')"
      :aria-label="t('Note for the patient', 'Nota para el paciente')"
      data-cy="exercise-edit-notes"
    />
    <div class="grid grid-cols-[4.5rem_1fr_1fr] gap-2">
      <template v-if="!draft.progressive">
        <UiInput v-model="draft.sets" inputmode="numeric" class="w-full" :placeholder="t('Sets', 'Series')" :aria-label="t('Sets', 'Series')" data-cy="exercise-edit-sets" />
        <UiInput v-model="draft.reps" class="w-full" :placeholder="t('Reps or time', 'Reps o tiempo')" :aria-label="t('Reps or time', 'Reps o tiempo')" data-cy="exercise-edit-reps" />
      </template>
      <span v-else class="col-span-2 flex items-center text-[12.5px] text-ink-muted">{{ t('No fixed number', 'Sin número fijo') }}</span>
      <UiInput v-model="draft.frequency" class="w-full" :placeholder="t('How often', 'Frecuencia')" :aria-label="t('How often', 'Frecuencia')" data-cy="exercise-edit-frequency" />
    </div>
    <label class="flex items-center gap-2 text-[12.5px] text-ink-700">
      <input v-model="draft.progressive" type="checkbox" class="rounded border-line-control text-brand-text focus:ring-brand" data-cy="exercise-edit-progressive" />
      {{ t('Progressive: they build up as they can', 'Progresivo: va aumentando según pueda') }}
    </label>
    <p class="text-[12px] text-ink-muted">{{ t('The days they have ticked stay. If they have the app, they get a notification that it changed.', 'Se mantienen los días que ha marcado. Si tiene la app, le llega un aviso del cambio.') }}</p>
  </div>
</template>
