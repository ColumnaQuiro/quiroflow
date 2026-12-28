import { describe, expect, it } from 'vitest'
import { evaluateBranch, factKey } from '../../utils/automationConditions'
import { conditionText, emptyLookup, stepTitle } from '../../utils/automationDescribe'
import { VISIT_WAIT_RECHECK_MINUTES, isVisitWait, visitWaitPlan } from '../../utils/automationTiming'
import { findProblems, formsSentBefore, withAtom, type DraftRule, type DraftStep } from '../../utils/automationTree'

// "Send the form when they book; one week before the visit, remind whoever
// has not filled it in; again the day before." A wait counted back from the
// visit, and a branch on whether the form came back.

const VISIT = '2026-12-20T10:00:00.000Z'
const DAY = 1440
const FORM = '11111111-1111-4111-8111-111111111111'
const es = (_en: string, es: string) => es

let n = 0
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
const step = (action_type: string, position: number, config: Record<string, any> = {}, parent: DraftStep | null = null, branch: string | null = null): DraftStep => ({
  id: id(),
  action_type,
  config,
  parent_id: parent?.id ?? null,
  branch,
  position,
})
const rule = (trigger_event = 'appointment.booked'): DraftRule =>
  withAtom({ name: 'Formulario', trigger_event, filters: {}, is_marketing: false, dry_run: false, entry_mode: 'every_time', exit_on: [], quiet_hours: null, segment: null }) as DraftRule

describe('a wait counted back from the visit', () => {
  const weekBefore = { before_visit_minutes: 7 * DAY }

  it('is told apart from an ordinary wait', () => {
    expect(isVisitWait(weekBefore)).toBe(true)
    expect(isVisitWait({ delay_minutes: DAY })).toBe(false)
    expect(isVisitWait({ before_visit_minutes: 0 })).toBe(true)
  })

  it('waits until that moment, looking at the visit again every few hours', () => {
    const now = new Date('2026-12-01T10:00:00.000Z')
    const plan = visitWaitPlan(weekBefore, VISIT, now)
    expect(plan.kind).toBe('wait')
    if (plan.kind !== 'wait') return
    expect(plan.until.toISOString()).toBe('2026-12-13T10:00:00.000Z')
    expect(plan.parkUntil.getTime()).toBe(now.getTime() + VISIT_WAIT_RECHECK_MINUTES * 60_000)
  })

  it('parks no longer than the moment itself when it is close', () => {
    const now = new Date('2026-12-13T08:00:00.000Z')
    const plan = visitWaitPlan(weekBefore, VISIT, now)
    expect(plan.kind === 'wait' && plan.parkUntil.toISOString()).toBe('2026-12-13T10:00:00.000Z')
  })

  it('follows a visit moved later', () => {
    const now = new Date('2026-12-13T10:05:00.000Z')
    expect(visitWaitPlan(weekBefore, VISIT, now).kind).toBe('passed')
    expect(visitWaitPlan(weekBefore, '2026-12-27T10:00:00.000Z', now).kind).toBe('wait')
  })

  it('skips what follows when booked too late for it, by default', () => {
    const now = new Date('2026-12-18T10:00:00.000Z') // booked two days before
    expect(visitWaitPlan(weekBefore, VISIT, now)).toEqual({ kind: 'passed', reason: 'passed', skip: true })
    expect(visitWaitPlan({ ...weekBefore, if_passed: 'continue' }, VISIT, now)).toEqual({ kind: 'passed', reason: 'passed', skip: false })
  })

  it('never sends once the visit has started, whatever the step says', () => {
    const now = new Date('2026-12-20T10:30:00.000Z')
    expect(visitWaitPlan({ ...weekBefore, if_passed: 'continue' }, VISIT, now)).toEqual({ kind: 'passed', reason: 'started', skip: true })
  })

  it('has nothing to count from without a visit', () => {
    expect(visitWaitPlan(weekBefore, null, new Date())).toMatchObject({ kind: 'passed', reason: 'no_visit' })
  })

  it('reads on the canvas', () => {
    const lookup = emptyLookup()
    expect(stepTitle(es, step('delay', 0, weekBefore), lookup)).toBe('Esperar hasta 7 días antes de la cita')
    expect(stepTitle(es, step('delay', 0, { before_visit_minutes: 120 }), lookup)).toBe('Esperar hasta 2 horas antes de la cita')
    expect(stepTitle(es, step('delay', 0, { delay_minutes: DAY }), lookup)).toBe('Esperar 1 día')
  })

  it('needs a trigger about an appointment', () => {
    const wait = step('delay', 0, weekBefore)
    expect(findProblems(rule(), [wait], null)).toEqual([])
    const problems = findProblems(rule('lead.created'), [wait], null)
    expect(problems.some((p) => p.message[1].includes('necesita un disparador de cita'))).toBe(true)
  })
})

describe('whether the form came back', () => {
  const done = { field: 'doc_completed', op: 'is_true', doc_template_id: FORM } as const
  const notDone = { ...done, op: 'is_false' } as const

  it('is keyed by the form, so two forms are two questions', () => {
    expect(factKey(done)).toBe(`doc_completed:${FORM}`)
  })

  it('goes down "No" for whoever has not filled it in', () => {
    expect(evaluateBranch({ conditions: [done] }, { [factKey(done)]: false })).toBe(false)
    expect(evaluateBranch({ conditions: [notDone] }, { [factKey(done)]: false })).toBe(true)
    expect(evaluateBranch({ conditions: [done] }, { [factKey(done)]: true })).toBe(true)
  })

  it('reads on the canvas', () => {
    const lookup = { ...emptyLookup(), docTemplates: [{ id: FORM, title: 'Formulario Primera Consulta', fields: [] }] }
    expect(conditionText(es, done, lookup)).toBe('Ha rellenado «Formulario Primera Consulta»')
    expect(conditionText(es, notDone, lookup)).toBe('No ha rellenado «Formulario Primera Consulta»')
  })

  it('asked only since the automation started is another question, and says so', () => {
    const since = { ...done, since_start: true } as const
    expect(factKey(since)).not.toBe(factKey(done))
    expect(evaluateBranch({ conditions: [since] }, { [factKey(done)]: true, [factKey(since)]: false })).toBe(false)
    expect(conditionText(es, since, emptyLookup())).toBe('Ha rellenado el formulario · desde que empezó esta automatización')
  })

  it('must say which form, and needs no value', () => {
    expect(findProblems(rule(), [step('branch', 0, { conditions: [done] })], null)).toEqual([])
    const problems = findProblems(rule(), [step('branch', 0, { conditions: [{ field: 'doc_completed', op: 'is_true' }] })], null)
    expect(problems.some((p) => p.message[1].includes('no dice qué formulario'))).toBe(true)
  })

  it('offers the form an email sent, not only a WhatsApp', () => {
    const email = step('email', 0, { subject: 'Formulario', body: '<p>Hola</p>', form_button: true, doc_template_id: FORM })
    const wait = step('delay', 1, { before_visit_minutes: 7 * DAY })
    const branch = step('branch', 2, { conditions: [done] })
    expect(formsSentBefore([email, wait, branch], branch.id)).toEqual([FORM])
  })
})
