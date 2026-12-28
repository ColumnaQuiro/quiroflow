import { describe, expect, it } from 'vitest'
import { helpAnswerAsText, helpBold, helpNoteParts, helpSlotsFrom, helpTitle, readHelpAnswer } from '../../utils/helpAnswer'

const raw = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ outcome: 'answered', intro: 'Así:', steps: ['Abre **Ajustes**.'], outro: '', screen: '/calendar', guide: 'none', show_slots: false, source: '', follow_ups: [], team_message: '', ...over })
const read = (over?: Record<string, unknown>) => readHelpAnswer(raw(over), (s) => s)

describe('readHelpAnswer', () => {
  it('reads an answer, leaving out what is empty', () => {
    expect(read()).toEqual({ body: 'Así:', source: null, showSlots: false, payload: { outcome: 'answered', steps: ['Abre **Ajustes**.'], screen: '/calendar' } })
  })
  it('takes the screen from the guide, so the two cannot disagree', () => {
    expect(read({ guide: 'holidays' })!.payload).toMatchObject({ guide: 'holidays', screen: '/settings/clinics' })
  })
  it('drops a screen or a guide that does not exist', () => {
    const p = read({ screen: '/admin', guide: 'delete_everything' })!.payload
    expect(p.screen).toBeUndefined()
    expect(p.guide).toBeUndefined()
  })
  it('says nothing beyond the kind of answer when it is not one', () => {
    expect(read({ outcome: 'unknown' })!.payload).toEqual({ outcome: 'unknown' })
    expect(read({ outcome: 'person', team_message: 'No sale el pago.' })!.payload).toEqual({ outcome: 'person', teamMessage: 'No sale el pago.' })
  })
  it('is null for anything that is not an answer', () => {
    expect(readHelpAnswer('Hola', (s) => s)).toBeNull()
    expect(read({ outcome: 'other' })).toBeNull()
    expect(read({ intro: '', steps: [] })).toBeNull()
  })
})

describe('free times', () => {
  const slot = (starts: string, id: string | null) => ({ starts, practitioner: id && `P ${id}`, practitioner_id: id })
  it('are grouped by day and person, without days that have none', () => {
    const s = helpSlotsFrom({ appointment_type_id: 't', location_id: 'c', days: [{ date: '2026-12-29', free: [slot('09:30', 'a'), slot('09:30', 'b'), slot('10:00', 'a')] }, { date: '2026-12-30', free: [] }] })
    expect(s).toEqual({ typeId: 't', clinicId: 'c', days: [{ date: '2026-12-29', people: [{ id: 'a', name: 'P a', times: ['09:30', '10:00'] }, { id: 'b', name: 'P b', times: ['09:30'] }] }] })
  })
  it('are null when there are none', () => {
    expect(helpSlotsFrom({ appointment_type_id: 't', location_id: 'c', days: [{ date: '2026-12-29', free: [] }] })).toBeNull()
  })
})

describe('texts', () => {
  it('splits the names in bold', () => {
    expect(helpBold('Abre **Ajustes** ya')).toEqual([{ text: 'Abre ', bold: false }, { text: 'Ajustes', bold: true }, { text: ' ya', bold: false }])
  })
  it('is plain for the team', () => {
    expect(helpAnswerAsText('Así:', { outcome: 'answered', steps: ['Abre **Ajustes**.'] })).toBe('Así:\n1. Abre Ajustes.')
  })
  it('fits a title and an Inbox note', () => {
    expect(helpTitle('a '.repeat(80)).length).toBeLessThanOrEqual(90)
    const parts = helpNoteParts(Array.from({ length: 200 }, (_, i) => `línea ${i} con algo de texto`).join('\n'))
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((p) => p.length <= 1900)).toBe(true)
  })
})
