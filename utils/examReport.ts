// Reports › Exams (pages/reports/exams.vue and the app's): every exam done in
// a period and how many adjustments the patient has had since.
//
// - An exam is a completed visit whose type is at stage "first visit" or
//   "revision" (Appointment Types › stage).
// - Its adjustments are the patient's completed visits at stage "adjustment"
//   after it and before their next exam, whoever did them and at whichever
//   clinic. With no later exam they count up to now, not to the period's end:
//   the question is how close somebody is to their next reassessment.
//
// Pure, so the arithmetic is unit-tested (tests/unit/exam-report.test.ts);
// composables/useExamReport.ts reads the visits.

export const EXAM_STAGES = ['first_visit', 'revision'] as const
export type ExamStage = (typeof EXAM_STAGES)[number]
export const isExamStage = (stage: string | null | undefined): stage is ExamStage => stage === 'first_visit' || stage === 'revision'

export interface ExamVisit {
  id: string
  patientId: string
  startsAt: string
  stage: string
}
export interface ExamRow {
  id: string
  patientId: string
  patientName: string
  startsAt: string
  typeName: string
  stage: ExamStage
  adjustments: number
}

/**
 * The exams with their adjustments counted. `visits` are the completed exams
 * and adjustments of those patients from the first of the exams on -- not
 * only the ones the report is filtered to, or an exam done by somebody else
 * would not stop the count.
 */
export function countAdjustmentsSinceExam(exams: Omit<ExamRow, 'adjustments'>[], visits: ExamVisit[]): ExamRow[] {
  const byPatient = new Map<string, { at: number; exam: boolean }[]>()
  for (const v of visits) {
    const exam = isExamStage(v.stage)
    if (!exam && v.stage !== 'adjustment') continue
    const list = byPatient.get(v.patientId) ?? []
    list.push({ at: Date.parse(v.startsAt), exam })
    byPatient.set(v.patientId, list)
  }
  return exams.map((e) => {
    const at = Date.parse(e.startsAt)
    const later = (byPatient.get(e.patientId) ?? []).filter((v) => v.at > at)
    const next = Math.min(...later.filter((v) => v.exam).map((v) => v.at))
    return { ...e, adjustments: later.filter((v) => !v.exam && v.at < next).length }
  })
}

export type ExamSortKey = 'date' | 'adjustments'
/** A sorted copy. Equal counts go newest exam first, whichever way the counts run. */
export function sortExamRows(rows: ExamRow[], key: ExamSortKey, descending: boolean): ExamRow[] {
  const way = descending ? -1 : 1
  const byDate = (a: ExamRow, b: ExamRow) => Date.parse(a.startsAt) - Date.parse(b.startsAt)
  return [...rows].sort((a, b) => (key === 'date' ? byDate(a, b) * way : (a.adjustments - b.adjustments) * way || -byDate(a, b)) || a.id.localeCompare(b.id))
}
