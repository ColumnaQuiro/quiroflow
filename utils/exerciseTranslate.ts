// "Traducir desde …" in the exercise editor: one exercise's name and
// instructions from its principal language into another
// (server/api/exercises/translate.post.ts). Pure, so it is tested without a
// model.

import { exerciseLanguageLabel } from './exerciseTranslations'

export const EXERCISE_TRANSLATE_NAME_MAX = 200
export const EXERCISE_TRANSLATE_INSTRUCTIONS_MAX = 4000

const TRANSLATED_FIELDS = {
  name: { type: 'string' },
  instructions: { type: 'string' },
} as const

// required is read off the properties: a literal two-string array reads to
// the i18n extractor as an [English, Español] pair.
export const EXERCISE_TRANSLATE_SCHEMA = {
  type: 'object',
  properties: TRANSLATED_FIELDS,
  required: Object.keys(TRANSLATED_FIELDS),
  additionalProperties: false,
}

export const EXERCISE_TRANSLATE_SYSTEM_PROMPT = [
  'You translate home exercises that a chiropractic or physiotherapy clinic gives its patients.',
  'Translate the name and the instructions into the language asked for, as a clinician who is a native speaker of it would write them for a patient: plain, direct, in the same tone and person as the original.',
  'Keep line breaks, numbers, sides (left/right), counts and timings exactly. Use the usual name of the exercise in that language where one exists.',
  'Return only the translation. If the instructions are empty, return an empty string for them.',
].join('\n')

export function exerciseTranslateUserMessage(input: { name: string; instructions: string; from: string; to: string }): string {
  return [
    `From: ${exerciseLanguageLabel(input.from)} (${input.from})`,
    `Into: ${exerciseLanguageLabel(input.to)} (${input.to})`,
    '',
    `Name: ${input.name}`,
    '',
    'Instructions:',
    input.instructions || '(none)',
  ].join('\n')
}

/** The model's answer, or null when it is not one. */
export function cleanExerciseTranslation(value: unknown): { name: string; instructions: string } | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const name = typeof v.name === 'string' ? v.name.trim() : ''
  const instructions = typeof v.instructions === 'string' ? v.instructions.trim() : ''
  if (!name) return null
  return { name: name.slice(0, EXERCISE_TRANSLATE_NAME_MAX), instructions: instructions.slice(0, EXERCISE_TRANSLATE_INSTRUCTIONS_MAX) }
}
