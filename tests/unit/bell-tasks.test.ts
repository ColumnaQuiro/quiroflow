import { describe, expect, it } from 'vitest'
import { claimTitle, groupOldTasks, groupTasks, isOldTask, kindOfTask, leaveDates, noticeTarget, noticeText, snoozeChoices, taskTarget, taskTitle, type BellNotice, type BellTask } from '../../utils/bellTasks'

const t = (en: string) => en
const es = (_en: string, s: string) => s
const NOW = new Date(2026, 11, 28, 10, 0).getTime()
const clock = { locale: 'en-GB', hour: { hour: '2-digit', hourCycle: 'h23' } as Intl.DateTimeFormatOptions, now: NOW }
const people: Record<string, string> = { me: 'Marta Vidal', other: 'Luis Soto' }
const name = (id: string) => people[id] ?? ''

function task(over: Partial<BellTask>): BellTask {
  return {
    id: 'x', title: 'Llamar', due_at: null, done_at: null, created_at: new Date(NOW).toISOString(), snoozed_until: null, created_by: null, kind: null,
    conversation_key: null, patient_id: null, lead_id: null, role_id: null, rule_id: null, appointment_id: null, receptionist_handover: false, own_patient_claim: false,
    patients: null, leads: null, automation_rules: null, ...over,
  } as BellTask
}
const iris = { patient_id: 'p1', patients: { first_name: 'Iris', last_name: 'Molina' } }

describe('what a task is', () => {
  it('reads the kind from what raised it', () => {
    expect(kindOfTask(task({ receptionist_handover: true }))).toBe('chat')
    expect(kindOfTask(task({ appointment_id: 'a' }))).toBe('visit')
    expect(kindOfTask(task({ rule_id: 'r' }))).toBe('automation')
    expect(kindOfTask(task({ kind: 'payment', rule_id: 'r' }))).toBe('payment')
    expect(kindOfTask(task({}))).toBe('team')
  })
  it('names the person when the title does not, and only then', () => {
    expect(taskTitle(task({ title: 'Send the report', ...iris }), t, name, 'me')).toBe('Send the report · Iris Molina')
    expect(taskTitle(task({ title: 'Llamar a Iris', ...iris }), t, name, 'me')).toBe('Llamar a Iris')
  })
  it('says who passed a chat, unless it was the reader', () => {
    const chat = { kind: 'chat', conversation_key: 'p1', ...iris } as Partial<BellTask>
    expect(taskTitle(task({ ...chat, created_by: 'other' }), es, name, 'me')).toBe('Luis te ha pasado el chat de Iris Molina')
    expect(taskTitle(task({ ...chat, created_by: 'me' }), es, name, 'me')).toBe('Contestar a Iris Molina')
  })
  it('keeps a visit that is close in a handover', () => {
    expect(taskTitle(task({ receptionist_handover: true, title: 'Responder a Iris (cita mañana a las 10:00): pide hablar', ...iris }), es, name, 'me')).toBe('Contestar a Iris Molina (cita mañana a las 10:00)')
  })
  it('leads to the chat, the ratings or the record', () => {
    expect(taskTarget(task({ kind: 'chat', conversation_key: 'lead:9' }))).toEqual({ type: 'chat', key: 'lead:9' })
    expect(taskTarget(task({ kind: 'review', ...iris }))).toEqual({ type: 'ratings', patientId: 'p1' })
    expect(taskTarget(task(iris))).toEqual({ type: 'patient', id: 'p1' })
    expect(taskTarget(task({}))).toBeNull()
  })
})

describe('groups', () => {
  const auto = (id: string, first: string, over: Partial<BellTask> = {}) =>
    task({ id, rule_id: 'r', title: `Llamar a ${first}`, patients: { first_name: first, last_name: 'X' }, automation_rules: { name: 'Sin próxima cita' }, ...over })
  it('puts what one automation asks for several people in one row', () => {
    const rows = groupTasks([auto('1', 'Ana'), task({ id: '2' }), auto('3', 'Leo')], (x) => x.title)
    expect(rows.map((r) => [r.title, r.tasks.length])).toEqual([['Sin próxima cita', 2], ['Llamar', 1]])
  })
  it('does not group what people wrote', () => {
    expect(groupTasks([task({ id: '1' }), task({ id: '2' })], (x) => x.title)).toHaveLength(2)
  })
  it('counts a month from the last time it was due, asked for or put off', () => {
    const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString()
    expect(isOldTask(task({ created_at: ago(31) }), NOW)).toBe(true)
    expect(isOldTask(task({ created_at: ago(31), snoozed_until: ago(2) }), NOW)).toBe(false)
    expect(isOldTask(task({ created_at: ago(29) }), NOW)).toBe(false)
  })
  it('groups the old ones by what they are, most first', () => {
    const rows = groupOldTasks([task({ id: '1' }), auto('2', 'Ana'), auto('3', 'Leo')], t)
    expect(rows.map((r) => [r.title, r.tasks.length])).toEqual([['Sin próxima cita', 2], ['Tasks from the team', 1]])
  })
})

describe('dates', () => {
  it('drops "this afternoon" once it is here', () => {
    expect(snoozeChoices(NOW, t, 'en-GB', clock.hour).map((c) => c.key)).toEqual(['afternoon', 'tomorrow', 'week'])
    expect(snoozeChoices(new Date(2026, 11, 28, 17).getTime(), t, 'en-GB', clock.hour).map((c) => c.key)).toEqual(['tomorrow', 'week'])
  })
  it('"next week" is the coming Monday, never today', () => {
    const week = snoozeChoices(NOW, t, 'en-GB', clock.hour).at(-1)!.at
    expect([week.getDay(), week.getDate()]).toEqual([1, 4])
  })
  it('writes the days of a leave', () => {
    expect(leaveDates({ starts_on: '2027-01-04', ends_on: '2027-01-08' }, 'es-ES', es)).toBe('del 4 al 8 de enero')
    expect(leaveDates({ starts_on: '2027-01-15', ends_on: '2027-01-15' }, 'es-ES', es)).toBe('el viernes 15 de enero')
  })
})

describe('notices', () => {
  const notice = (over: Partial<BellNotice>) => ({ id: 'n', kind: 'visit', data: {}, patient_id: null, appointment_id: null, read_at: null, created_at: '', patients: null, ...over }) as BellNotice
  const say = (n: BellNotice) => noticeText(n, clock, t, (cents, cur) => `${cents / 100} ${cur}`)
  it('writes a visit on the clinic’s clock', () => {
    const n = notice({ data: { event: 'cancelled', starts_at: '2027-01-04T09:00:00Z', time_zone: 'Europe/Madrid' }, patients: { first_name: 'Iris', last_name: 'Molina' } })
    expect(say(n).title).toBe('Iris Molina’s visit was cancelled')
    expect(say(n).detail).toContain('10:00')
  })
  it('names the payslip’s month', () => {
    expect(say(notice({ kind: 'document', data: { count: 1, category: 'payslip', period: '2026-12-01' } })).detail).toMatch(/December 2026/)
    expect(say(notice({ kind: 'document', data: { count: 3 } })).title).toBe('You have 3 new documents')
  })
  it('leads where it can be acted on', () => {
    expect(noticeTarget(notice({ kind: 'absence_decided' }))).toEqual({ type: 'jornada' })
    expect(noticeTarget(notice({ kind: 'mention', data: { key: 'lead:2' } }))).toEqual({ type: 'chat', key: 'lead:2' })
    expect(noticeTarget(notice({ kind: 'patient_action', data: { what: 'waitlist' }, patient_id: 'p' }))).toEqual({ type: 'waitlist' })
  })
})

describe('claimTitle', () => {
  const claim = (over: Partial<BellTask> = {}) => task({ own_patient_claim: true, title: 'Paciente propio de Nora Ríos', ...over })
  it('names the colleague and the patient on one line', () => {
    expect(claimTitle(claim({ patients: { first_name: 'Clara', last_name: 'Montes' } }), es)).toBe('Paciente propio de Nora Ríos: Clara Montes')
    expect(claimTitle(claim({ patients: { first_name: 'Clara', last_name: 'Montes' } }), (en) => en)).toBe('Nora Ríos’s own patient: Clara Montes')
  })
  it('still says whose it is when the patient cannot be read', () => {
    expect(claimTitle(claim(), es)).toBe('Paciente propio de Nora Ríos')
  })
})
