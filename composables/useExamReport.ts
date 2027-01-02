import { addDaysToDate, startOfLocalDate } from '../utils/clinicClock'
import { countAdjustmentsSinceExam, EXAM_STAGES, sortExamRows, type ExamRow, type ExamSortKey, type ExamStage, type ExamVisit } from '../utils/examReport'
import { regionalLocale, screenRegion } from '../utils/uiLanguage'
import type { DateRange } from './useDateRangePresets'
import { fetchAllRows } from './useFetchAllRows'

// Reports › Exams, shared by the web (pages/reports/exams.vue) and the app:
// the reads, the exam type and sort chosen, and the words of its four
// columns. The counting is utils/examReport.ts.
//
// Two reads: the exams in the period, as filtered; then every exam and
// adjustment of those patients since, unfiltered, because the count goes on
// past the period and whoever saw them.

interface ExamQueryRow {
  id: string
  patient_id: string
  starts_at: string
  appointment_types: { name: string; stage: string } | null
  patients: { first_name: string | null; last_name: string | null } | null
}
interface SinceQueryRow {
  id: string
  patient_id: string
  starts_at: string
  appointment_types: { stage: string } | null
}

export function useExamReport(filters: { range: Ref<DateRange>; practitionerId: Ref<string>; clinicId: Ref<string> }) {
  const supabase = useSupabaseClient()
  const t = useT()
  const { timeZone } = useAccountTimeZone()

  const all = ref<ExamRow[]>([])
  const loading = ref(true)
  const failed = ref(false)

  // Only the latest answer may write: a slow earlier one would show another
  // period's exams.
  let run = 0
  async function load() {
    const mine = ++run
    loading.value = true
    failed.value = false
    const from = startOfLocalDate(filters.range.value.from, timeZone.value).toISOString()
    const before = startOfLocalDate(addDaysToDate(filters.range.value.to, 1), timeZone.value).toISOString()
    try {
      const exams = await fetchAllRows<ExamQueryRow>((f, tt) => {
        let q = supabase
          .from('appointments')
          .select('id, patient_id, starts_at, appointment_types!inner(name, stage), patients(first_name, last_name)')
          .eq('status', 'completed')
          .is('deleted_at', null)
          .not('patient_id', 'is', null)
          .in('appointment_types.stage', [...EXAM_STAGES])
          .gte('starts_at', from)
          .lt('starts_at', before)
        if (filters.practitionerId.value) q = q.eq('practitioner_id', filters.practitionerId.value)
        if (filters.clinicId.value) q = q.eq('clinic_id', filters.clinicId.value)
        return q.order('starts_at').order('id').range(f, tt) as unknown as PromiseLike<{ data: ExamQueryRow[] | null; error: unknown }>
      })
      const ids = [...new Set(exams.map((e) => e.patient_id))]
      const chunks = Array.from({ length: Math.ceil(ids.length / 150) }, (_unused, i) => ids.slice(i * 150, i * 150 + 150))
      const since = await Promise.all(
        chunks.map((some) =>
          fetchAllRows<SinceQueryRow>(
            (f, tt) =>
              supabase
                .from('appointments')
                .select('id, patient_id, starts_at, appointment_types!inner(stage)')
                .eq('status', 'completed')
                .is('deleted_at', null)
                .in('patient_id', some)
                .in('appointment_types.stage', [...EXAM_STAGES, 'adjustment'])
                .gte('starts_at', from)
                .order('starts_at')
                .order('id')
                .range(f, tt) as unknown as PromiseLike<{ data: SinceQueryRow[] | null; error: unknown }>,
          ),
        ),
      )
      if (mine !== run) return
      const visits: ExamVisit[] = since.flat().map((v) => ({ id: v.id, patientId: v.patient_id, startsAt: v.starts_at, stage: v.appointment_types?.stage ?? '' }))
      all.value = countAdjustmentsSinceExam(
        exams.map((e) => ({
          id: e.id,
          patientId: e.patient_id,
          patientName: [e.patients?.first_name, e.patients?.last_name].filter(Boolean).join(' ') || '—',
          startsAt: e.starts_at,
          typeName: e.appointment_types?.name ?? '',
          stage: e.appointment_types?.stage as ExamStage,
        })),
        visits,
      )
    } catch (e) {
      if (mine !== run) return
      console.error('[exams report]', e)
      failed.value = true
      all.value = []
    } finally {
      if (mine === run) loading.value = false
    }
  }

  const stage = ref<'' | ExamStage>('')
  const sortKey = ref<ExamSortKey>('date')
  const descending = ref(true)
  function sortBy(key: ExamSortKey) {
    descending.value = sortKey.value === key ? !descending.value : true
    sortKey.value = key
  }
  const rows = computed(() => sortExamRows(all.value.filter((r) => !stage.value || r.stage === stage.value), sortKey.value, descending.value))

  const stages = computed<{ id: '' | ExamStage; label: string; count: number }[]>(() => [
    { id: '', label: t('Both exam types', 'Ambos tipos'), count: all.value.length },
    { id: 'first_visit', label: t('New client exam', 'Primer examen'), count: all.value.filter((r) => r.stage === 'first_visit').length },
    { id: 'revision', label: t('Re-exam', 'Reexamen'), count: all.value.filter((r) => r.stage === 'revision').length },
  ])

  const examDate = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: timeZone.value })

  // American chiropractic offices say "practice member"; the rest of the app,
  // and everywhere else, says patient.
  const columns = computed(() => ({
    date: t('Exam Date', 'Fecha del examen'),
    type: t('Exam Type', 'Tipo de examen'),
    name: screenRegion() === 'us' ? t("Practice Member's Name", 'Paciente') : t('Patient', 'Paciente'),
    adjustments: t('Adjustments Since Exam', 'Ajustes desde el examen'),
  }))
  /** What is on screen, as the four columns of a spreadsheet. */
  const sheet = () => [
    [columns.value.date, columns.value.type, columns.value.name, columns.value.adjustments],
    ...rows.value.map((r) => [examDate(r.startsAt), r.typeName, r.patientName, r.adjustments]),
  ]
  const fileName = (extension: string) => `${t('exams', 'examenes')}-${filters.range.value.from}-${filters.range.value.to}.${extension}`

  return { rows, loading, failed, load, timeZone, stage, stages, sortKey, descending, sortBy, columns, examDate, sheet, fileName }
}
