// What a patient is told to do with a home exercise they already have: the
// note under it and its dose. The clinic can change these after giving it
// (useStaffExercises.update, ExercisesInstructionsFields), which keeps the
// ticks -- they hang off the same row -- and tells the patient.

/** What the patient is told to do with an exercise they have: editable after it is given. */
export interface ExerciseInstructions {
  notes: string | null
  sets: number | null
  reps: string | null
  frequency: string | null
  progressive: boolean
}

export function exerciseInstructionsChanged(a: ExerciseInstructions, b: ExerciseInstructions): boolean {
  return (a.notes ?? null) !== (b.notes ?? null) || (a.sets ?? null) !== (b.sets ?? null) || (a.reps ?? null) !== (b.reps ?? null) || (a.frequency ?? null) !== (b.frequency ?? null) || !!a.progressive !== !!b.progressive
}

/** The edit form's values: sets as typed, so a half-typed number is not lost. */
export interface ExerciseInstructionsDraft {
  notes: string
  sets: string
  reps: string
  frequency: string
  progressive: boolean
}

export function exerciseInstructionsDraft(pe: ExerciseInstructions): ExerciseInstructionsDraft {
  return { notes: pe.notes ?? '', sets: pe.sets == null ? '' : String(pe.sets), reps: pe.reps ?? '', frequency: pe.frequency ?? '', progressive: !!pe.progressive }
}

export function exerciseInstructionsFromDraft(d: ExerciseInstructionsDraft): ExerciseInstructions {
  const n = Number.parseInt(d.sets, 10)
  return { notes: d.notes.trim() || null, sets: Number.isFinite(n) && n > 0 ? n : null, reps: d.reps.trim() || null, frequency: d.frequency.trim() || null, progressive: d.progressive }
}

/** The push for a changed note or dose, in the patient's language (es unless 'en'). */
export function exerciseUpdatedPush(name: string | null, language: string | null): { title: string; body: string } {
  if (language === 'en') {
    return { title: 'Exercise updated', body: name ? `Your clinic has changed the instructions for ${name}.` : 'Your clinic has changed the instructions for one of your exercises.' }
  }
  return { title: 'Ejercicio actualizado', body: name ? `Tu clínica ha cambiado las indicaciones de ${name}.` : 'Tu clínica ha cambiado las indicaciones de uno de tus ejercicios.' }
}
