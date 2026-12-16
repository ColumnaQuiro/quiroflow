import type { DocAnswerFormat, DocField } from './docFields'
import { answerInOriginal } from './docTranslations'

// Which blocks of a patient form are showing, given the answers so far
// ("If yes, how many times a week?" shows only after "Yes"), and what a
// form still needs before it can be sent.
//
// One reading for every place that cares: the form as the patient fills it
// (DocBlocks), the check before it is sent (the patient's link and the
// reception iPad), and the answers a practitioner reads afterwards
// (DocAnswers). A block that is hidden has its answer cleared, so nothing
// the patient typed before changing their mind is kept, and nothing reading
// answers later needs to know about conditions at all.
//
// It fails open: a condition naming a block that no longer exists, or one
// that is not a choice or tick box, shows the block. A question nobody can
// see is lost; one that should have been hidden is only one more question.
//
// Pure: imported by components, pages and the unit tests.

const STATIC = new Set(['heading', 'text'])

export function isEmptyDocAnswer(value: DocField['value']): boolean {
  return value === null || value === undefined || value === false || (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0)
}

/** Whether `controller`'s answer meets the condition on a block that depends on it. */
function conditionMet(controller: DocField, options: string[] | undefined): boolean {
  if (controller.type === 'checkbox') return controller.value === true
  if (controller.type !== 'choice') return true
  // A copy sent in another language answers in its own words; the
  // condition is written in the original's.
  const answer = answerInOriginal(controller, controller.value)
  const given = (Array.isArray(answer) ? answer : [answer]).filter((v): v is string => typeof v === 'string' && v.trim() !== '')
  if (!options || options.length === 0) return given.length > 0
  return given.some((v) => options.includes(v))
}

/** Every block's id, and whether it is showing. */
export function docFieldVisibility(fields: DocField[]): Map<string, boolean> {
  const byId = new Map(fields.map((f) => [f.id, f]))
  const shown = new Map<string, boolean>()
  const visit = (field: DocField, seen: Set<string>): boolean => {
    const known = shown.get(field.id)
    if (known !== undefined) return known
    let result = true
    const rule = field.showIf
    const controller = rule ? byId.get(rule.field) : undefined
    // A loop (A shows if B, B shows if A) cannot be answered: both show.
    if (rule && controller && controller.id !== field.id && !seen.has(controller.id)) {
      seen.add(field.id)
      result = visit(controller, seen) && conditionMet(controller, rule.options)
    }
    shown.set(field.id, result)
    return result
  }
  for (const f of fields) visit(f, new Set())
  return shown
}

/** The blocks that are showing, in order. */
export function visibleDocFields(fields: DocField[]): DocField[] {
  const shown = docFieldVisibility(fields)
  return fields.filter((f) => shown.get(f.id) !== false)
}

function emptyAnswer(field: DocField): DocField['value'] {
  if (field.type === 'checkbox') return false
  if (field.type === 'choice' && field.multiple) return []
  return null
}

/**
 * The form with every hidden block's answer cleared. The same array when
 * nothing changed, so a caller can tell whether to emit.
 */
export function clearHiddenDocAnswers(fields: DocField[]): DocField[] {
  const shown = docFieldVisibility(fields)
  let changed = false
  const next = fields.map((f) => {
    if (shown.get(f.id) !== false || STATIC.has(f.type) || isEmptyDocAnswer(f.value)) return f
    changed = true
    return { ...f, value: emptyAnswer(f) }
  })
  return changed ? next : fields
}

const FORMAT_CHECKS: Record<DocAnswerFormat, RegExp> = {
  number: /^-?\d+(?:[.,]\d+)?$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  phone: /^\+?[\d\s().-]{6,}$/,
}

/** Whether a written answer fits its block's format. An empty answer always does. */
export function docAnswerFitsFormat(field: DocField): boolean {
  if (field.type !== 'short_text' || !field.format || typeof field.value !== 'string') return true
  const value = field.value.trim()
  return value === '' || (FORMAT_CHECKS[field.format]?.test(value) ?? true)
}

export type DocAnswerProblem = { field: DocField; problem: 'missing' } | { field: DocField; problem: DocAnswerFormat }

/** The first showing block that stops the form being sent, or null. */
export function firstDocAnswerProblem(fields: DocField[]): DocAnswerProblem | null {
  for (const field of visibleDocFields(fields)) {
    if (STATIC.has(field.type)) continue
    if (field.required && isEmptyDocAnswer(field.value)) return { field, problem: 'missing' }
    if (!docAnswerFitsFormat(field)) return { field, problem: field.format! }
  }
  return null
}

/**
 * The blocks a block can depend on: choice questions with options and tick
 * boxes, above it in the form (patients answer from the top), plus whatever
 * it already depends on, so moving it never hides its current setting.
 */
export function docShowIfControllers(fields: DocField[], index: number): DocField[] {
  const self = fields[index]
  const current = self?.showIf?.field
  return fields.filter((f, i) => f.id !== self?.id && ((f.type === 'choice' && (f.options ?? []).length > 0) || f.type === 'checkbox') && (i < index || f.id === current))
}

/**
 * The form after an option of `controllerId` was renamed or removed (`to`
 * null): conditions that named it follow it, so renaming "Yes" to "Yes, I
 * do" does not hide every question behind it for good.
 */
export function followDocOptionChange(fields: DocField[], controllerId: string, from: string, to: string | null): DocField[] {
  return fields.map((f) => {
    if (f.showIf?.field !== controllerId || !f.showIf.options?.includes(from)) return f
    const options = f.showIf.options.flatMap((o) => (o === from ? (to === null ? [] : [to]) : [o]))
    // No options left would read as "any answer": a different condition
    // from the one set. Without it the block simply shows.
    if (options.length === 0) {
      const { showIf: _gone, ...rest } = f
      return rest
    }
    return { ...f, showIf: { ...f.showIf, options } }
  })
}

/** The form after `removedId` was removed: nothing keeps depending on it. */
export function dropDocShowIf(fields: DocField[], removedId: string): DocField[] {
  return fields.map((f) => {
    if (f.showIf?.field !== removedId) return f
    const { showIf: _gone, ...rest } = f
    return rest
  })
}
