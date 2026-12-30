import type { DocField } from './docFields'

/**
 * A form saved while the patient writes: which answers have changed since the
 * last save. Only those are sent (save_public_patient_doc_draft matches them
 * by block id and leaves the rest alone), so a second tab of the same link,
 * opened before anything was written, cannot blank what the first one saved.
 */
const keyOf = (value: unknown) => JSON.stringify(value ?? null)

export type SavedAnswers = Record<string, string>

export function answersOf(fields: DocField[]): SavedAnswers {
  return Object.fromEntries(fields.filter((f) => f.id).map((f) => [f.id, keyOf(f.value)]))
}

export function changedAnswers(saved: SavedAnswers, fields: DocField[]): { id: string; value: unknown }[] {
  return fields.filter((f) => f.id && keyOf(f.value) !== (saved[f.id] ?? 'null')).map((f) => ({ id: f.id, value: f.value ?? null }))
}
