import type { DocField } from './docFields'

// A visit note written on a clinic's own template (Settings > Note templates)
// rather than in the four SOAP boxes.
//
// A template is a list of the blocks a patient form is built from
// (utils/docFields.ts). A 'heading' block starts a section; everything under
// it, up to the next heading, belongs to it. A note written on one keeps its
// own copy of those blocks with the answers in them (visit_notes.fields), and
// ALSO the whole note as plain text in visit_notes.body, which is what every
// reader that predates templates shows: the phone app already installed, the
// clinical history PDF, the previous-visit card.
//
// What a template adds over a form the practitioner fills in is where a field
// starts from. `fillFrom` names the patient-form question it repeats, so
// "Reason for visit" opens holding what the patient answered on the intake
// form; `remember` starts it from the patient's last note on the same
// template. Either way the answer is marked with where it came from (`origin`)
// until the practitioner changes it: what the patient wrote and what the
// practitioner found are not the same kind of statement, and the note says
// which is which.

type T = (en: string, es: string) => string

/** Blocks that hold no answer. */
const STATIC = new Set(['heading', 'text'])

export interface NoteTemplateLike {
  id: string
  name: string
  appointment_type_ids?: string[] | null
}

/** The template a visit of this appointment type opens on, or null for SOAP. */
export function templateForAppointmentType<Tpl extends NoteTemplateLike>(templates: Tpl[], appointmentTypeId: string | null | undefined): Tpl | null {
  if (!appointmentTypeId) return null
  return templates.find((tpl) => (tpl.appointment_type_ids ?? []).includes(appointmentTypeId)) ?? null
}

function emptyValue(field: DocField): DocField['value'] {
  if (field.type === 'checkbox') return false
  if (field.type === 'choice') return field.multiple ? [] : null
  return null
}

export function noteFieldAnswered(field: DocField): boolean {
  if (STATIC.has(field.type)) return false
  const v = field.value
  if (field.type === 'checkbox') return v === true
  if (Array.isArray(v)) return v.some((x) => typeof x === 'string' && x.trim() !== '')
  if (typeof v === 'number') return true
  return typeof v === 'string' && v.trim() !== ''
}

/** A template's blocks as a note not yet written: no answers, nothing marked. */
export function blankNoteFields(fields: unknown): DocField[] {
  const list = Array.isArray(fields) ? (fields as DocField[]) : []
  return list.map((f) => {
    const { origin: _origin, ...rest } = f
    return { ...rest, value: emptyValue(f) }
  })
}

/** Whether nothing has been answered yet: a note like that is never saved. */
export function noteIsBlank(fields: DocField[]): boolean {
  return !fields.some(noteFieldAnswered)
}

/** One answer as words: "7/10", "Work, Posture", "Yes". Empty when unanswered. */
export function noteAnswerText(field: DocField, t: T): string {
  if (!noteFieldAnswered(field)) return ''
  const v = field.value
  if (field.type === 'checkbox') return t('Yes', 'Sí')
  if (field.type === 'signature') return t('(signed)', '(firmado)')
  if (field.type === 'drawable_image') return t('(drawing)', '(dibujo)')
  if (Array.isArray(v)) return v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).join(', ')
  if (field.type === 'scale' && typeof v === 'number') return `${v}/10`
  if (field.type === 'rating' && typeof v === 'number') return `${v}/5`
  return String(v ?? '').trim()
}

export interface NoteAnswerRow {
  id: string
  label: string
  text: string
  origin?: 'patient' | 'last'
  /** A drawing or a signature: the picture itself, shown instead of `text`. */
  image?: string
}
export interface NoteSectionView {
  /** The heading it sits under; null for what comes before the first one. */
  title: string | null
  rows: NoteAnswerRow[]
}

/** A note's answers, section by section, leaving out what was not answered. */
export function noteSections(fields: unknown, t: T): NoteSectionView[] {
  const list = Array.isArray(fields) ? (fields as DocField[]) : []
  const sections: NoteSectionView[] = []
  let current: NoteSectionView = { title: null, rows: [] }
  for (const f of list) {
    if (!f) continue
    if (f.type === 'heading') {
      if (current.rows.length) sections.push(current)
      current = { title: (f.label ?? '').trim() || null, rows: [] }
      continue
    }
    const text = noteAnswerText(f, t)
    if (!text) continue
    const picture = (f.type === 'drawable_image' || f.type === 'signature') && typeof f.value === 'string' && f.value.startsWith('data:image/') ? f.value : undefined
    current.rows.push({ id: f.id, label: (f.label ?? '').trim(), text, ...(f.origin ? { origin: f.origin } : {}), ...(picture ? { image: picture } : {}) })
  }
  if (current.rows.length) sections.push(current)
  return sections
}

/**
 * The note as text, for visit_notes.body: each section's heading on a line of
 * its own, its answers as "Label: answer" under it, a blank line between
 * sections. Empty when nothing was answered.
 */
export function composeTemplatedNote(fields: unknown, t: T): string {
  return noteSections(fields, t)
    .map((section) => [...(section.title ? [section.title] : []), ...section.rows.map((row) => (row.label ? `${row.label}: ${row.text}` : row.text))].join('\n'))
    .join('\n\n')
}

/** The line a collapsed templated note shows: its first answers. */
export function templatedNotePreview(fields: unknown, t: T, maxLength = 120): string {
  const flat = noteSections(fields, t)
    .flatMap((s) => s.rows)
    .slice(0, 4)
    .map((row) => (row.label ? `${row.label}: ${row.text}` : row.text))
    .join(' · ')
    .replace(/\s+/g, ' ')
  return flat.length > maxLength ? `${flat.slice(0, maxLength - 1)}…` : flat
}

// --- where a field starts from --------------------------------------------------------

/** The key a template field names a patient-form question by. */
export function fillFromKey(docTemplateId: string, blockId: string): string {
  return `${docTemplateId}:${blockId}`
}

/**
 * What the patient answered, by the question it answers. `docs` are the
 * patient's completed forms, newest first: the latest answer to a question is
 * the one that counts.
 */
export function patientAnswerIndex(docs: { template_id: string | null; fields: unknown }[]): Map<string, DocField> {
  const index = new Map<string, DocField>()
  for (const doc of docs) {
    if (!doc.template_id || !Array.isArray(doc.fields)) continue
    for (const f of doc.fields as DocField[]) {
      if (!f?.id || !noteFieldAnswered(f)) continue
      const key = fillFromKey(doc.template_id, f.id)
      if (!index.has(key)) index.set(key, f)
    }
  }
  return index
}

/**
 * An answer given in one block, as the value of another, or undefined when it
 * does not fit. A question the patient ticked options for fills a text field
 * as words; it only fills another options field with the options that field
 * actually has.
 */
export function carriedValue(target: DocField, source: DocField, t: T): DocField['value'] | undefined {
  if (!noteFieldAnswered(source)) return undefined
  const v = source.value
  switch (target.type) {
    case 'short_text':
    case 'long_text': {
      if (source.type === 'signature' || source.type === 'drawable_image') return undefined
      return noteAnswerText(source, t) || undefined
    }
    case 'choice': {
      const options = target.options ?? []
      const given = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && x.trim() !== '')
      const known = given.filter((x) => options.includes(x))
      if (target.multiple) return known.length ? known : undefined
      return known[0]
    }
    case 'scale':
    case 'rating':
      return source.type === target.type && typeof v === 'number' ? v : undefined
    case 'checkbox':
      return source.type === 'checkbox' && v === true ? true : undefined
    case 'date':
      return source.type === 'date' && typeof v === 'string' ? v : undefined
    case 'drawable_image':
      // A drawing only carries onto the same diagram.
      return source.type === 'drawable_image' && typeof v === 'string' && (source.imagePath ?? null) === (target.imagePath ?? null) ? v : undefined
    default:
      return undefined
  }
}

/**
 * Fills the fields nobody has answered yet from what the patient said on a
 * form (`fillFrom`) and, failing that, from their last note on this template
 * (`remember`). A field that already holds an answer is left exactly as it is.
 */
export function prefillNoteFields(fields: DocField[], sources: { answers?: Map<string, DocField>; last?: DocField[] | null }, t: T): DocField[] {
  const lastById = new Map((sources.last ?? []).map((f) => [f.id, f]))
  return fields.map((f) => {
    if (STATIC.has(f.type) || noteFieldAnswered(f)) return f
    const answered = f.fillFrom ? sources.answers?.get(f.fillFrom) : undefined
    const fromPatient = answered ? carriedValue(f, answered, t) : undefined
    if (fromPatient !== undefined) return { ...f, value: fromPatient, origin: 'patient' as const }
    const before = f.remember ? lastById.get(f.id) : undefined
    const fromLast = before ? carriedValue(f, before, t) : undefined
    if (fromLast !== undefined) return { ...f, value: fromLast, origin: 'last' as const }
    return f
  })
}

/** "Copy last note": every field takes what the last note on this template held. */
export function copyNoteValues(fields: DocField[], last: DocField[] | null | undefined, t: T): DocField[] {
  const lastById = new Map((last ?? []).map((f) => [f.id, f]))
  return fields.map((f) => {
    if (STATIC.has(f.type)) return f
    const before = lastById.get(f.id)
    const value = before ? carriedValue(f, before, t) : undefined
    return value === undefined ? f : { ...f, value, origin: 'last' as const }
  })
}

/**
 * The fields after an edit: a field whose answer changed is no longer "what
 * the patient said" or "from the last note" -- it is what the practitioner
 * wrote.
 */
export function withOriginsCleared(before: DocField[], after: DocField[]): DocField[] {
  const previous = new Map(before.map((f) => [f.id, f]))
  return after.map((f) => {
    if (!f.origin) return f
    const was = previous.get(f.id)
    if (was && JSON.stringify(was.value ?? null) === JSON.stringify(f.value ?? null)) return f
    const { origin: _origin, ...rest } = f
    return rest
  })
}

/**
 * Adds a line of text to the note from outside it ("Bring" on a form answer
 * or a section of the last visit): onto the first long answer, or the first
 * short one. Null when the template has no text field to take it.
 */
export function appendToNote(fields: DocField[], text: string): DocField[] | null {
  const index = fields.findIndex((f) => f.type === 'long_text')
  const target = index !== -1 ? index : fields.findIndex((f) => f.type === 'short_text')
  if (target === -1) return null
  return fields.map((f, i) => {
    if (i !== target) return f
    const current = typeof f.value === 'string' ? f.value.trim() : ''
    const { origin: _origin, ...rest } = f
    return { ...rest, value: current ? `${current}\n${text}` : text }
  })
}
