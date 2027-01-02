import { describe, expect, it } from 'vitest'
import { countAdjustmentsSinceExam, sortExamRows, type ExamRow, type ExamVisit } from '../../utils/examReport'

// Reports › Exams (utils/examReport.ts): each exam, and the adjustments the
// patient has had between it and their next one.

let n = 0
const visit = (patientId: string, startsAt: string, stage: string): ExamVisit => ({ id: `v${++n}`, patientId, startsAt, stage })
const exam = (v: ExamVisit): Omit<ExamRow, 'adjustments'> => ({ id: v.id, patientId: v.patientId, patientName: v.patientId, startsAt: v.startsAt, typeName: 'Exam', stage: v.stage as ExamRow['stage'] })
const counts = (exams: ExamVisit[], visits: ExamVisit[]) => countAdjustmentsSinceExam(exams.map(exam), visits).map((r) => r.adjustments)

describe('countAdjustmentsSinceExam', () => {
  it('stops at the next exam, and the next exam starts from zero', () => {
    const first = visit('a', '2026-10-01T09:00:00Z', 'first_visit')
    const again = visit('a', '2026-12-01T09:00:00Z', 'revision')
    const before = Array.from({ length: 12 }, (_, i) => visit('a', `2026-10-${String(i + 5).padStart(2, '0')}T09:00:00Z`, 'adjustment'))
    const after = Array.from({ length: 4 }, (_, i) => visit('a', `2026-12-0${i + 2}T09:00:00Z`, 'adjustment'))
    expect(counts([first, again], [first, ...before, again, ...after])).toEqual([12, 4])
  })

  it('stops at an exam the report does not list', () => {
    const first = visit('a', '2026-10-01T09:00:00Z', 'first_visit')
    const elsewhere = visit('a', '2026-11-01T09:00:00Z', 'revision')
    const all = [first, visit('a', '2026-10-10T09:00:00Z', 'adjustment'), elsewhere, visit('a', '2026-11-10T09:00:00Z', 'adjustment')]
    expect(counts([first], all)).toEqual([1])
  })

  it('leaves out other patients, other kinds of visit and what came before the exam', () => {
    const e = visit('a', '2026-10-10T09:00:00Z', 'revision')
    const all = [
      visit('a', '2026-10-09T09:00:00Z', 'adjustment'),
      e,
      visit('a', '2026-10-11T09:00:00Z', 'report'),
      visit('b', '2026-10-12T09:00:00Z', 'adjustment'),
    ]
    expect(counts([e], all)).toEqual([0])
  })

  it('counts an adjustment later on the day of the exam, and compares instants rather than text', () => {
    const e = visit('a', '2026-10-10T09:00:00+00:00', 'first_visit')
    expect(counts([e], [e, visit('a', '2026-10-10T11:30:00+02:00', 'adjustment')])).toEqual([1])
  })
})

describe('sortExamRows', () => {
  const row = (id: string, startsAt: string, adjustments: number): ExamRow => ({ id, patientId: id, patientName: id, startsAt, typeName: 'Exam', stage: 'revision', adjustments })
  const rows = [row('x', '2026-10-01T09:00:00Z', 3), row('y', '2026-10-03T09:00:00Z', 8), row('z', '2026-10-02T09:00:00Z', 3)]
  const ids = (r: ExamRow[]) => r.map((e) => e.id).join('')
  it('sorts by date and by adjustments, both ways, without touching the list', () => {
    expect(ids(sortExamRows(rows, 'date', true))).toBe('yzx')
    expect(ids(sortExamRows(rows, 'date', false))).toBe('xzy')
    expect(ids(sortExamRows(rows, 'adjustments', true))).toBe('yzx')
    expect(ids(sortExamRows(rows, 'adjustments', false))).toBe('zxy')
    expect(ids(rows)).toBe('xyz')
  })
})
