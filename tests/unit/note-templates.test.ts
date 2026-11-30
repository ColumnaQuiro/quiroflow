import { describe, expect, it } from 'vitest'
import type { DocField } from '../../utils/docFields'
import {
  appendToNote,
  blankNoteFields,
  carriedValue,
  composeTemplatedNote,
  copyNoteValues,
  fillFromKey,
  noteIsBlank,
  noteSections,
  patientAnswerIndex,
  prefillNoteFields,
  templateForAppointmentType,
  templatedNotePreview,
  withOriginsCleared,
} from '../../utils/noteTemplates'

// A visit note written on a clinic's template: what it reads as, and where
// its fields start from. The people are invented.

const t = (en: string) => en

/** A first-visit template: two sections, one field fed by the intake form, one remembered. */
const template = (): DocField[] => [
  { id: 'h1', type: 'heading', label: 'Condition' },
  { id: 'reason', type: 'long_text', label: 'Reason for visit', value: null, fillFrom: fillFromKey('intake', 'q-reason') },
  { id: 'pain', type: 'scale', label: 'Pain', value: null },
  { id: 'stress', type: 'choice', label: 'Physical stress', multiple: true, options: ['Desk work', 'Posture', 'Lifting'], value: [], fillFrom: fillFromKey('intake', 'q-stress') },
  { id: 'note', type: 'text', label: 'Ask about red flags.' },
  { id: 'h2', type: 'heading', label: 'Exam' },
  { id: 'adjusted', type: 'short_text', label: 'Adjusted', value: null, remember: true },
  { id: 'smoker', type: 'checkbox', label: 'Smoker', value: false },
]

describe('which template a visit opens on', () => {
  const templates = [
    { id: 'first', name: 'First visit', appointment_type_ids: ['type-first', 'type-first-en'] },
    { id: 'adj', name: 'Adjustment', appointment_type_ids: [] },
  ]
  it('the one set for its appointment type; SOAP (null) otherwise', () => {
    expect(templateForAppointmentType(templates, 'type-first-en')?.id).toBe('first')
    expect(templateForAppointmentType(templates, 'type-adjustment')).toBeNull()
    expect(templateForAppointmentType(templates, null)).toBeNull()
  })
})

describe('a templated note as text and as sections', () => {
  const filled = (): DocField[] => {
    const f = template()
    f[1]!.value = 'Low back pain down the right leg'
    f[1]!.origin = 'patient'
    f[2]!.value = 7
    f[3]!.value = ['Desk work', 'Posture']
    f[6]!.value = 'C1 L, L5 R'
    return f
  }

  it('reads section by section, leaving out what was not answered and the fixed text', () => {
    expect(noteSections(filled(), t)).toEqual([
      {
        title: 'Condition',
        rows: [
          { id: 'reason', label: 'Reason for visit', text: 'Low back pain down the right leg', origin: 'patient' },
          { id: 'pain', label: 'Pain', text: '7/10' },
          { id: 'stress', label: 'Physical stress', text: 'Desk work, Posture' },
        ],
      },
      { title: 'Exam', rows: [{ id: 'adjusted', label: 'Adjusted', text: 'C1 L, L5 R' }] },
    ])
  })

  it('is stored as readable text: each heading, then "Label: answer" lines', () => {
    expect(composeTemplatedNote(filled(), t)).toBe(
      'Condition\nReason for visit: Low back pain down the right leg\nPain: 7/10\nPhysical stress: Desk work, Posture\n\nExam\nAdjusted: C1 L, L5 R',
    )
  })

  it('a section nobody answered is not there at all, and a blank note is no text', () => {
    const f = filled()
    f[6]!.value = ''
    expect(noteSections(f, t).map((s) => s.title)).toEqual(['Condition'])
    expect(composeTemplatedNote(template(), t)).toBe('')
    expect(noteIsBlank(template())).toBe(true)
    expect(noteIsBlank(filled())).toBe(false)
  })

  it('answers before the first heading form a section with no title', () => {
    const fields: DocField[] = [{ id: 'a', type: 'short_text', label: 'How it went', value: 'Better' }, { id: 'h', type: 'heading', label: 'Plan' }, { id: 'b', type: 'short_text', label: 'Next', value: '2 weeks' }]
    expect(noteSections(fields, t).map((s) => s.title)).toEqual([null, 'Plan'])
    expect(composeTemplatedNote(fields, t)).toBe('How it went: Better\n\nPlan\nNext: 2 weeks')
  })

  it('a drawing is a picture in the sections and a word in the text', () => {
    const fields: DocField[] = [{ id: 'd', type: 'drawable_image', label: 'Posture', value: 'data:image/png;base64,AAAA' }]
    expect(noteSections(fields, t)[0]!.rows[0]).toEqual({ id: 'd', label: 'Posture', text: '(drawing)', image: 'data:image/png;base64,AAAA' })
    expect(composeTemplatedNote(fields, t)).toBe('Posture: (drawing)')
  })

  it('a ticked box says Yes; an unticked one is not an answer', () => {
    const fields: DocField[] = [{ id: 'a', type: 'checkbox', label: 'Smoker', value: true }, { id: 'b', type: 'checkbox', label: 'Pregnant', value: false }]
    expect(composeTemplatedNote(fields, t)).toBe('Smoker: Yes')
  })

  it('the folded line is the first answers', () => {
    expect(templatedNotePreview(filled(), t, 60)).toBe('Reason for visit: Low back pain down the right leg · Pain: …')
  })

  it('reads nothing from fields that are not a list', () => {
    expect(noteSections(null, t)).toEqual([])
    expect(composeTemplatedNote(undefined, t)).toBe('')
  })
})

describe('where a field starts from', () => {
  // The patient's completed forms, newest first.
  const docs = [
    { template_id: 'intake', fields: [{ id: 'q-reason', type: 'short_text', label: 'What brings you in?', value: 'Low back pain' }, { id: 'q-stress', type: 'choice', label: 'Tick what applies', multiple: true, options: ['Desk work', 'Driving'], value: ['Desk work', 'Driving'] }] },
    { template_id: 'intake', fields: [{ id: 'q-reason', type: 'short_text', label: 'What brings you in?', value: 'Neck pain, last year' }] },
    { template_id: null, fields: [{ id: 'q-reason', type: 'short_text', label: 'Loose document', value: 'Ignored' }] },
  ]

  it('the latest answer to a question is the one that counts', () => {
    const index = patientAnswerIndex(docs)
    expect(index.get(fillFromKey('intake', 'q-reason'))?.value).toBe('Low back pain')
    expect(index.size).toBe(2)
  })

  it('fills from the patient form and marks it; only options the field has carry over', () => {
    const out = prefillNoteFields(blankNoteFields(template()), { answers: patientAnswerIndex(docs) }, t)
    expect(out.find((f) => f.id === 'reason')).toMatchObject({ value: 'Low back pain', origin: 'patient' })
    // "Driving" is not one of this field's options.
    expect(out.find((f) => f.id === 'stress')).toMatchObject({ value: ['Desk work'], origin: 'patient' })
    expect(out.find((f) => f.id === 'pain')!.origin).toBeUndefined()
  })

  it('remembers a field from the last note on the template, when nothing else fills it', () => {
    const last: DocField[] = [{ id: 'adjusted', type: 'short_text', label: 'Adjusted', value: 'C1 L' }, { id: 'pain', type: 'scale', label: 'Pain', value: 5 }]
    const out = prefillNoteFields(blankNoteFields(template()), { last }, t)
    expect(out.find((f) => f.id === 'adjusted')).toMatchObject({ value: 'C1 L', origin: 'last' })
    // Pain is not set to remember: every visit asks it afresh.
    expect(out.find((f) => f.id === 'pain')!.value).toBeNull()
  })

  it('never touches a field that already holds an answer', () => {
    const fields = blankNoteFields(template())
    fields[1]!.value = 'Typed by the practitioner'
    const out = prefillNoteFields(fields, { answers: patientAnswerIndex(docs) }, t)
    expect(out[1]).toMatchObject({ value: 'Typed by the practitioner' })
    expect(out[1]!.origin).toBeUndefined()
  })

  it('an options answer fills a text field as words, and a text answer never ticks options', () => {
    const options: DocField = { id: 's', type: 'choice', label: 'x', multiple: true, options: ['A', 'B'], value: ['A', 'B'] }
    const text: DocField = { id: 't', type: 'short_text', label: 'x', value: 'A' }
    expect(carriedValue({ id: 'n', type: 'long_text', label: 'x' }, options, t)).toBe('A, B')
    expect(carriedValue({ id: 'n', type: 'choice', label: 'x', options: ['A', 'B'] }, text, t)).toBe('A')
    expect(carriedValue({ id: 'n', type: 'choice', label: 'x', options: ['Z'] }, text, t)).toBeUndefined()
    expect(carriedValue({ id: 'n', type: 'scale', label: 'x' }, text, t)).toBeUndefined()
  })

  it('"Copy last note" brings every field the last note answered', () => {
    const last: DocField[] = [{ id: 'adjusted', type: 'short_text', label: 'Adjusted', value: 'C1 L' }, { id: 'pain', type: 'scale', label: 'Pain', value: 5 }]
    const out = copyNoteValues(blankNoteFields(template()), last, t)
    expect(out.find((f) => f.id === 'pain')).toMatchObject({ value: 5, origin: 'last' })
    expect(out.find((f) => f.id === 'reason')!.value).toBeNull()
  })

  it('a template copy starts with no answers and nothing marked', () => {
    const dirty = template()
    dirty[1]!.value = 'left over'
    dirty[1]!.origin = 'patient'
    dirty[7]!.value = true
    const blank = blankNoteFields(dirty)
    expect(blank[1]).toMatchObject({ value: null })
    expect(blank[1]!.origin).toBeUndefined()
    expect(blank[3]!.value).toEqual([])
    expect(blank[7]!.value).toBe(false)
    // Where it starts from is part of the template, and stays.
    expect(blank[1]!.fillFrom).toBe(fillFromKey('intake', 'q-reason'))
  })
})

describe('editing a note', () => {
  it('an answer the practitioner changes is no longer the patient\'s; one left alone still is', () => {
    const before: DocField[] = [
      { id: 'a', type: 'short_text', label: 'Reason', value: 'Low back pain', origin: 'patient' },
      { id: 'b', type: 'choice', label: 'Stress', multiple: true, options: ['A', 'B'], value: ['A'], origin: 'patient' },
    ]
    const after: DocField[] = [{ ...before[0]!, value: 'Low back pain, three weeks' }, { ...before[1]! }]
    const out = withOriginsCleared(before, after)
    expect(out[0]!.origin).toBeUndefined()
    expect(out[1]!.origin).toBe('patient')
  })

  it('brings a line into the first long answer, or the first short one, or says it cannot', () => {
    const out = appendToNote(template(), 'Children: two')!
    expect(out[1]!.value).toBe('Children: two')
    expect(appendToNote(out, 'Runs twice a week')![1]!.value).toBe('Children: two\nRuns twice a week')
    expect(appendToNote([{ id: 's', type: 'short_text', label: 'x', value: null }], 'A')![0]!.value).toBe('A')
    expect(appendToNote([{ id: 'c', type: 'checkbox', label: 'x', value: false }], 'A')).toBeNull()
  })
})
