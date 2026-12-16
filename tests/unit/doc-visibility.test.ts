import { describe, it, expect } from 'vitest'
import type { DocField } from '../../utils/docFields'
import {
  clearHiddenDocAnswers,
  docAnswerFitsFormat,
  docFieldVisibility,
  docShowIfControllers,
  dropDocShowIf,
  firstDocAnswerProblem,
  followDocOptionChange,
  visibleDocFields,
} from '../../utils/docVisibility'

// "If yes, how many times a week?": a block that shows only after an answer,
// and what a form needs before it can be sent.

function form(alcohol: string | null, extra: Partial<Record<string, Partial<DocField>>> = {}): DocField[] {
  const base: DocField[] = [
    { id: 'h', type: 'heading', label: 'Chemical stress', value: null },
    { id: 'alcohol', type: 'choice', label: 'Do you drink alcohol?', options: ['Yes', 'No'], value: alcohol, required: true },
    { id: 'times', type: 'short_text', label: 'How many times per week?', format: 'number', required: true, value: null, showIf: { field: 'alcohol', options: ['Yes'] } },
    { id: 'brand', type: 'short_text', label: 'Which drinks?', value: null, showIf: { field: 'times' } },
    { id: 'sign', type: 'signature', label: '', required: true, value: 'data:image/png;base64,x' },
  ]
  return base.map((f) => ({ ...f, ...(extra[f.id] ?? {}) }))
}

describe('docFieldVisibility', () => {
  it('shows a block only while its question has one of the answers', () => {
    expect(docFieldVisibility(form(null)).get('times')).toBe(false)
    expect(docFieldVisibility(form('No')).get('times')).toBe(false)
    expect(docFieldVisibility(form('Yes')).get('times')).toBe(true)
  })

  it('hides what depends on a hidden block, whatever that block holds', () => {
    const fields = form('No', { times: { value: '3' } })
    expect(docFieldVisibility(fields).get('brand')).toBe(false)
  })

  it('with no options, shows on any answer to a non-choice controller', () => {
    expect(docFieldVisibility(form('Yes', { times: { value: '3' } })).get('brand')).toBe(true)
  })

  it('reads a multiple choice answer by any of its picks', () => {
    const fields: DocField[] = [
      { id: 'diet', type: 'choice', label: 'Diet', options: ['Vegan', 'Fish', 'Red meat'], multiple: true, value: ['Vegan', 'Fish'] },
      { id: 'fish', type: 'short_text', label: 'Fish per week', value: null, showIf: { field: 'diet', options: ['Fish'] } },
      { id: 'meat', type: 'short_text', label: 'Red meat per week', value: null, showIf: { field: 'diet', options: ['Red meat'] } },
    ]
    const shown = docFieldVisibility(fields)
    expect(shown.get('fish')).toBe(true)
    expect(shown.get('meat')).toBe(false)
  })

  it('follows a tick box', () => {
    const fields: DocField[] = [
      { id: 'preg', type: 'checkbox', label: 'I am pregnant', value: false },
      { id: 'due', type: 'date', label: 'Due date', value: null, showIf: { field: 'preg' } },
    ]
    expect(docFieldVisibility(fields).get('due')).toBe(false)
    fields[0].value = true
    expect(docFieldVisibility(fields).get('due')).toBe(true)
  })

  it('reads a translated copy through the original wording', () => {
    const fields: DocField[] = [
      { id: 'alcohol', type: 'choice', label: '¿Bebes alcohol?', options: ['Sí', 'No'], sourceOptions: ['Yes', 'No'], value: 'Sí' },
      { id: 'times', type: 'short_text', label: '¿Cuántas veces?', value: null, showIf: { field: 'alcohol', options: ['Yes'] } },
    ]
    expect(docFieldVisibility(fields).get('times')).toBe(true)
  })

  it('fails open: a missing controller, or a loop, shows the block', () => {
    const missing: DocField[] = [{ id: 'a', type: 'short_text', label: 'A', value: null, showIf: { field: 'gone', options: ['Yes'] } }]
    expect(docFieldVisibility(missing).get('a')).toBe(true)
    const loop: DocField[] = [
      { id: 'a', type: 'checkbox', label: 'A', value: false, showIf: { field: 'b' } },
      { id: 'b', type: 'checkbox', label: 'B', value: false, showIf: { field: 'a' } },
    ]
    expect(() => docFieldVisibility(loop)).not.toThrow()
  })
})

describe('clearHiddenDocAnswers', () => {
  it('clears what the patient wrote before changing their answer', () => {
    const fields = form('No', { times: { value: '3' }, brand: { value: 'Wine' } })
    const cleared = clearHiddenDocAnswers(fields)
    expect(cleared.find((f) => f.id === 'times')?.value).toBeNull()
    expect(cleared.find((f) => f.id === 'brand')?.value).toBeNull()
    expect(cleared.find((f) => f.id === 'alcohol')?.value).toBe('No')
  })

  it('gives back the same array when nothing was hidden with an answer', () => {
    const fields = form('Yes', { times: { value: '3' } })
    expect(clearHiddenDocAnswers(fields)).toBe(fields)
  })

  it('empties a hidden multiple choice to a list and a tick box to false', () => {
    const fields: DocField[] = [
      { id: 'c', type: 'checkbox', label: 'Pregnant', value: false },
      { id: 'm', type: 'choice', label: 'Symptoms', options: ['A', 'B'], multiple: true, value: ['A'], showIf: { field: 'c' } },
      { id: 'k', type: 'checkbox', label: 'Twins', value: true, showIf: { field: 'c' } },
    ]
    const cleared = clearHiddenDocAnswers(fields)
    expect(cleared[1].value).toEqual([])
    expect(cleared[2].value).toBe(false)
  })
})

describe('firstDocAnswerProblem', () => {
  it('does not ask for a required question that is hidden', () => {
    expect(firstDocAnswerProblem(form('No'))).toBeNull()
  })

  it('asks for a required question once it shows', () => {
    expect(firstDocAnswerProblem(form('Yes'))).toMatchObject({ field: { id: 'times' }, problem: 'missing' })
  })

  it('asks for the first missing answer from the top', () => {
    expect(firstDocAnswerProblem(form(null))).toMatchObject({ field: { id: 'alcohol' }, problem: 'missing' })
  })

  it('refuses an answer that does not fit its format', () => {
    expect(firstDocAnswerProblem(form('Yes', { times: { value: 'often' } }))).toMatchObject({ field: { id: 'times' }, problem: 'number' })
    expect(firstDocAnswerProblem(form('Yes', { times: { value: '3,5' } }))).toBeNull()
  })

  it('treats a blank written answer as missing', () => {
    expect(firstDocAnswerProblem(form('Yes', { times: { value: '   ' } }))).toMatchObject({ problem: 'missing' })
  })
})

describe('docAnswerFitsFormat', () => {
  const field = (format: DocField['format'], value: string): DocField => ({ id: 'x', type: 'short_text', label: 'X', format, value })
  it('checks emails, numbers and phones, and lets anything empty through', () => {
    expect(docAnswerFitsFormat(field('email', 'ana@example.com'))).toBe(true)
    expect(docAnswerFitsFormat(field('email', 'ana@example'))).toBe(false)
    expect(docAnswerFitsFormat(field('number', '-12.5'))).toBe(true)
    expect(docAnswerFitsFormat(field('number', '12 years'))).toBe(false)
    expect(docAnswerFitsFormat(field('phone', '+1 (817) 555-0100'))).toBe(true)
    expect(docAnswerFitsFormat(field('phone', 'call me'))).toBe(false)
    expect(docAnswerFitsFormat(field('phone', ''))).toBe(true)
    expect(docAnswerFitsFormat(field(undefined, 'anything'))).toBe(true)
  })
})

describe('editing conditions', () => {
  it('offers choice questions and tick boxes above the block, and its current one', () => {
    const fields = form('Yes')
    expect(docShowIfControllers(fields, 2).map((f) => f.id)).toEqual(['alcohol'])
    expect(docShowIfControllers(fields, 0).map((f) => f.id)).toEqual([])
    const moved = [fields[2], fields[0], fields[1]]
    expect(docShowIfControllers(moved, 0).map((f) => f.id)).toEqual(['alcohol'])
  })

  it('follows a renamed option, and drops a condition left with none', () => {
    const renamed = followDocOptionChange(form('Yes'), 'alcohol', 'Yes', 'Yes, I do')
    expect(renamed[2].showIf).toEqual({ field: 'alcohol', options: ['Yes, I do'] })
    const removed = followDocOptionChange(form('Yes'), 'alcohol', 'Yes', null)
    expect(removed[2].showIf).toBeUndefined()
  })

  it('drops conditions on a removed block', () => {
    const dropped = dropDocShowIf(form('Yes'), 'alcohol')
    expect(dropped[2].showIf).toBeUndefined()
    expect(dropped[3].showIf).toEqual({ field: 'times' })
  })

  it('visibleDocFields keeps the order', () => {
    expect(visibleDocFields(form('No')).map((f) => f.id)).toEqual(['h', 'alcohol', 'sign'])
  })
})
