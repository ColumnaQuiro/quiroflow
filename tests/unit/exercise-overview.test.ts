import { describe, expect, it } from 'vitest'
import { emptyExerciseOverviewForm, exerciseOverviewCount, exerciseOverviewFilters, parseExerciseOverviewColumns } from '../../utils/exerciseOverview'

describe('exerciseOverviewFilters', () => {
  it('asks only for active patients when nothing is chosen', () => {
    expect(exerciseOverviewFilters(emptyExerciseOverviewForm())).toEqual({ status: 'active' })
  })

  it('names each filter as patients_matching reads it', () => {
    const form = { ...emptyExerciseOverviewForm(), types: ['t1'], done: 'mid' as const, silentDays: '7' as const, sinceVisit: 'no' as const, program: 'p1', regions: ['neck'], schedule: 'yes' as const, assignedBy: 'm1' }
    expect(exerciseOverviewFilters(form, '  ana ')).toEqual({
      status: 'active',
      q: 'ana',
      types: ['t1'],
      exerciseRegions: ['neck'],
      exerciseDone: 'mid',
      exerciseSilentDays: '7',
      exerciseSinceVisit: 'no',
      exerciseProgram: 'p1',
      exerciseSchedule: 'yes',
      exerciseAssignedBy: 'm1',
    })
  })
})

describe('exerciseOverviewCount', () => {
  it('counts a date range once and each type and zone by itself', () => {
    const form = { ...emptyExerciseOverviewForm(), types: ['a', 'b'], regions: ['neck'], lastVisitFrom: '2027-01-01', lastVisitTo: '2027-01-31', app: 'no' as const }
    expect(exerciseOverviewCount(form)).toBe(5)
    expect(exerciseOverviewCount(emptyExerciseOverviewForm())).toBe(0)
  })
})

describe('parseExerciseOverviewColumns', () => {
  it('keeps the table order, drops unknown keys and survives rubbish', () => {
    expect(parseExerciseOverviewColumns('["lastVisit","type","gone"]')).toEqual(['type', 'lastVisit'])
    expect(parseExerciseOverviewColumns('{')).toHaveLength(4)
    expect(parseExerciseOverviewColumns(null)).toHaveLength(4)
  })
})
