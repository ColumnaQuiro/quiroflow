// Reports → Statistics, the figures: one all-time read of appointments and
// appointment types, and every count, rate and PVA computed from it. The web
// page (pages/reports/statistics.vue) and the app's
// (mobile/pages/reports/statistics.vue) each carried the same ~280 lines of it,
// copied by hand, which is how a tile on the phone could drift from the same
// tile on the web. Both read it from here now; what is left in each page is
// how it is drawn (the chart colours, the PDF button, the phone's two-up
// cards).
//
// Relative imports, not `~/`: the mobile build reaches this file too.
import { computed, type Ref } from 'vue'
import { rangeBounds, type DateRange } from './useDateRangePresets'
import { shiftPeriodEnd } from '../utils/periodShift'
import { regionalLocale } from '../utils/uiLanguage'

export interface ReportStatisticsAppointment {
  patient_id: string
  starts_at: string
  status: string
  appointment_type_id: string | null
  practitioner_id: string | null
  clinic_id: string | null
  /** starts_at as epoch ms -- parsed once, not in every comparison below. */
  at: number
  /** The stage of its appointment type, resolved once at load. */
  stage: string | null
}

export interface ReportStatisticsType { id: string; name: string; stage: string | null }

export interface ReportStatisticsTile {
  key: string
  label: string
  value: number
  previous: number
  /** Still in the diary for this range -- the difference between this page and the calendar. */
  booked?: number
  /** Cancelled or no-show in this range: on the calendar, never attended. */
  missed?: number
}

/**
 * Every appointment, all-time and every status, with its type's stage, oldest
 * first; and the types. All-time because the funnel metrics need each
 * patient's full history to find the step after the one in range; every
 * status because the tiles report what was attended against what is still
 * booked, which is the difference the clinic sees when they compare this page
 * with their calendar.
 *
 * One request (report_statistics_rows): it was a count, a page per thousand
 * appointments and the types -- a dozen requests for a clinic with a few
 * years behind it. The rows come ordered by id, which breaks the ties of the
 * sort by time here. Throws when the read fails: an empty answer would read
 * as a quiet month rather than a failure.
 */
export async function readReportStatisticsRows(supabase: any): Promise<{
  appointments: ReportStatisticsAppointment[]
  types: ReportStatisticsType[]
}> {
  const { data, error } = await supabase.rpc('report_statistics_rows')
  if (error) throw error
  const rows = (data ?? {}) as {
    appointments?: Omit<ReportStatisticsAppointment, 'at' | 'stage'>[]
    appointment_types?: ReportStatisticsType[]
  }
  const types = rows.appointment_types ?? []
  const stageOf = new Map(types.map((type) => [type.id, type.stage]))
  const appointments = (rows.appointments ?? [])
    .map((a) => ({ ...a, at: Date.parse(a.starts_at), stage: stageOf.get(a.appointment_type_id ?? '') ?? null }))
    .sort((a, b) => a.at - b.at)
  return { appointments, types }
}

/** The same dates a month earlier, clamped to the month's end (31 Mar → 28 Feb). */
function shiftMonths(d: Date, months: number): Date {
  const shifted = new Date(d)
  shifted.setMonth(shifted.getMonth() + months)
  if (shifted.getDate() !== d.getDate()) shifted.setDate(0)
  return shifted
}

const TREND_MONTHS = 12

function monthBounds(key: string): { from: Date; to: Date } {
  const [y, m] = key.split('-').map(Number)
  return { from: new Date(y, m - 1, 1, 0, 0, 0, 0), to: new Date(y, m, 0, 23, 59, 59, 999) }
}

export function useReportStatistics(opts: {
  appointments: Ref<ReportStatisticsAppointment[]>
  types: Ref<ReportStatisticsType[]>
  range: Ref<DateRange>
  practitionerId: Ref<string>
  clinicId: Ref<string>
  t: (en: string, es: string) => string
  /** Today, for the twelve-month trend; a parameter for the tests. */
  now?: () => Date
}) {
  const { t } = opts
  // The dates in the labels, in the reader's language.
  const locale = () => regionalLocale(t('en-GB', 'es-ES'))
  const now = opts.now ?? (() => new Date())

  // practitioner/clinic filters apply to the full-history set before anything
  // else touches it, so every metric below (conversion, retention, ...) is
  // automatically scoped without needing its own filter logic.
  const filteredAppointments = computed(() => {
    const practitioner = opts.practitionerId.value
    const clinic = opts.clinicId.value
    if (!practitioner && !clinic) return opts.appointments.value
    return opts.appointments.value.filter((a) => {
      if (practitioner && a.practitioner_id !== practitioner) return false
      if (clinic && a.clinic_id !== clinic) return false
      return true
    })
  })

  // Every metric below this line counts attended visits only -- a booking
  // nobody turned up to is not a first visit, and never a conversion.
  const filteredCompleted = computed(() => filteredAppointments.value.filter((a) => a.status === 'completed'))

  // patient -> stage -> their attended visits at that stage, oldest first.
  // The funnel questions below are all "this patient's first X, and did a Y
  // follow it", and the chart asks them for twelve months as well as for the
  // range and the one before it. Answered by scanning every visit for every
  // patient, that was quadratic in the clinic's history; built once, each one
  // is a lookup.
  const completedByPatientStage = computed(() => {
    const index = new Map<string, Map<string, ReportStatisticsAppointment[]>>()
    for (const a of filteredCompleted.value) {
      if (!a.stage) continue
      let byStage = index.get(a.patient_id)
      if (!byStage) index.set(a.patient_id, (byStage = new Map()))
      const list = byStage.get(a.stage)
      if (list) list.push(a)
      else byStage.set(a.stage, [a])
    }
    return index
  })

  const rangeStart = computed(() => rangeBounds(opts.range.value).from)
  const rangeEnd = computed(() => rangeBounds(opts.range.value).to)
  const inRange = computed(() => {
    const from = rangeStart.value.getTime()
    const to = rangeEnd.value.getTime()
    return filteredCompleted.value.filter((a) => a.at >= from && a.at <= to)
  })

  const previousRange = computed(() => ({
    from: shiftMonths(rangeStart.value, -1),
    to: shiftPeriodEnd(rangeEnd.value, -1),
  }))

  const inPreviousRange = computed(() => {
    const from = previousRange.value.from.getTime()
    const to = previousRange.value.to.getTime()
    return filteredCompleted.value.filter((a) => a.at >= from && a.at <= to)
  })

  function countByStage(stage: string) {
    return inRange.value.filter((a) => a.stage === stage).length
  }
  function previousCountByStage(stage: string) {
    return inPreviousRange.value.filter((a) => a.stage === stage).length
  }

  // A patient's first and second revision, wherever they fall: "Revisión 1"
  // counts the patients whose first revision is in the window.
  function revisionOrdinalsIn(from: Date, to: Date) {
    const inWindow = (a: ReportStatisticsAppointment) => a.at >= from.getTime() && a.at <= to.getTime()
    let revision1 = 0
    let revision2 = 0
    for (const byStage of completedByPatientStage.value.values()) {
      const list = byStage.get('revision')
      if (!list) continue
      if (list[0] && inWindow(list[0])) revision1++
      if (list[1] && inWindow(list[1])) revision2++
    }
    return { revision1, revision2 }
  }

  // Of the patients whose first `fromStage` visit is in the window, how many
  // went on to a `toStage` visit afterwards (at any time).
  function stepConversion(fromStage: string, toStage: string, from: Date, to: Date) {
    const fromMs = from.getTime()
    const toMs = to.getTime()
    let reached = 0
    let converted = 0
    for (const byStage of completedByPatientStage.value.values()) {
      const start = byStage.get(fromStage)?.[0] // oldest first, so this is their first
      if (!start || start.at < fromMs || start.at > toMs) continue
      reached++
      if (byStage.get(toStage)?.some((a) => a.at > start.at)) converted++
    }
    if (reached === 0) return null
    return { pct: Math.round((converted / reached) * 100), converted, reached }
  }

  function overallRetentionIn(from: Date, to: Date): number | null {
    const fromMs = from.getTime()
    const toMs = to.getTime()
    const before = new Set<string>()
    const seen = new Set<string>()
    for (const a of filteredCompleted.value) {
      if (a.at < fromMs) before.add(a.patient_id)
      else if (a.at <= toMs) seen.add(a.patient_id)
    }
    if (seen.size === 0) return null
    return Math.round(([...seen].filter((id) => before.has(id)).length / seen.size) * 100)
  }

  // PVA: attended visits in the window per new patient in it (a first visit
  // or a first-visit offer).
  function pvaParts(from: Date, to: Date): { visits: number; newPatients: number } {
    const fromMs = from.getTime()
    const toMs = to.getTime()
    let visits = 0
    const newPatients = new Set<string>()
    for (const a of filteredCompleted.value) {
      if (a.at < fromMs || a.at > toMs) continue
      visits++
      if (a.stage === 'first_visit' || a.stage === 'first_visit_offer') newPatients.add(a.patient_id)
    }
    return { visits, newPatients: newPatients.size }
  }
  function pvaIn(from: Date, to: Date): number | null {
    const { visits, newPatients } = pvaParts(from, to)
    return newPatients === 0 ? null : visits / newPatients
  }

  function stageStatusCounts(stage: string) {
    const from = rangeStart.value.getTime()
    const to = rangeEnd.value.getTime()
    const rows = filteredAppointments.value.filter((a) => a.stage === stage && a.at >= from && a.at <= to)
    return {
      booked: rows.filter((a) => a.status === 'booked').length,
      missed: rows.filter((a) => a.status === 'cancelled' || a.status === 'no_show').length,
    }
  }

  const revisionOrdinals = computed(() => revisionOrdinalsIn(rangeStart.value, rangeEnd.value))
  const previousRevisionOrdinals = computed(() => revisionOrdinalsIn(previousRange.value.from, previousRange.value.to))

  const tiles = computed<ReportStatisticsTile[]>(() => [
    { key: 'first_visit', label: t('First visits', 'Primeras visitas'), value: countByStage('first_visit'), previous: previousCountByStage('first_visit'), ...stageStatusCounts('first_visit') },
    { key: 'first_visit_offer', label: t('First visit offers', 'Ofertas de primera visita'), value: countByStage('first_visit_offer'), previous: previousCountByStage('first_visit_offer'), ...stageStatusCounts('first_visit_offer') },
    { key: 'report', label: t('Reports', 'Informes'), value: countByStage('report'), previous: previousCountByStage('report'), ...stageStatusCounts('report') },
    { key: 'adjustment', label: t('Adjustments', 'Ajustes quiroprácticos'), value: countByStage('adjustment'), previous: previousCountByStage('adjustment'), ...stageStatusCounts('adjustment') },
    { key: 'revision1', label: t('Revision 1', 'Revisión 1'), value: revisionOrdinals.value.revision1, previous: previousRevisionOrdinals.value.revision1 },
    { key: 'revision2', label: t('Revision 2', 'Revisión 2'), value: revisionOrdinals.value.revision2, previous: previousRevisionOrdinals.value.revision2 },
    { key: 'maintenance', label: t('Maintenance visits', 'Visitas de mantenimiento'), value: countByStage('maintenance'), previous: previousCountByStage('maintenance'), ...stageStatusCounts('maintenance') },
    { key: 'total', label: t('Total completed visits', 'Total de visitas completadas'), value: inRange.value.length, previous: inPreviousRange.value.length },
  ])

  const conversionToAdjustment = computed(() => stepConversion('report', 'adjustment', rangeStart.value, rangeEnd.value))
  const retentionToMaintenance = computed(() => stepConversion('revision', 'maintenance', rangeStart.value, rangeEnd.value))
  const previousConversionToAdjustment = computed(() => stepConversion('report', 'adjustment', previousRange.value.from, previousRange.value.to))
  const previousRetentionToMaintenance = computed(() => stepConversion('revision', 'maintenance', previousRange.value.from, previousRange.value.to))

  // Of the patients seen in the range, the share who had been seen before it.
  const retentionRate = computed(() => {
    const beforeRange = new Set(filteredCompleted.value.filter((a) => a.at < rangeStart.value.getTime()).map((a) => a.patient_id))
    const patientsInRange = new Set(inRange.value.map((a) => a.patient_id))
    if (patientsInRange.size === 0) return null
    const returning = [...patientsInRange].filter((id) => beforeRange.has(id)).length
    return Math.round((returning / patientsInRange.size) * 100)
  })

  const pva = computed(() => pvaIn(rangeStart.value, rangeEnd.value))
  const pvaPartsLabel = computed(() => {
    const { visits, newPatients } = pvaParts(rangeStart.value, rangeEnd.value)
    const en = `${visits} ${visits === 1 ? 'visit' : 'visits'} · ${newPatients} new ${newPatients === 1 ? 'patient' : 'patients'}`
    const es = `${visits} ${visits === 1 ? 'visita' : 'visitas'} · ${newPatients} ${newPatients === 1 ? 'paciente nuevo' : 'pacientes nuevos'}`
    return t(en, es)
  })

  const previousRangeLabel = computed(() => {
    const fmt = (d: Date) => d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
    return `${fmt(previousRange.value.from)} – ${fmt(previousRange.value.to)}`
  })

  const trendMonthKeys = computed(() => {
    const keys: string[] = []
    const cursor = now()
    cursor.setDate(1)
    cursor.setMonth(cursor.getMonth() - (TREND_MONTHS - 1))
    for (let i = 0; i < TREND_MONTHS; i++) {
      keys.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`)
      cursor.setMonth(cursor.getMonth() + 1)
    }
    return keys
  })
  const trendLabels = computed(() =>
    trendMonthKeys.value.map((key) => {
      const [y, m] = key.split('-').map(Number)
      return new Date(y, m - 1, 1).toLocaleDateString(locale(), { month: 'short', year: '2-digit' })
    }),
  )
  const trendRates = computed(() =>
    trendMonthKeys.value.map((key) => {
      const { from, to } = monthBounds(key)
      return {
        key,
        conversion: stepConversion('report', 'adjustment', from, to)?.pct ?? null,
        retention: stepConversion('revision', 'maintenance', from, to)?.pct ?? null,
        overall: overallRetentionIn(from, to),
        pva: pvaIn(from, to),
      }
    }),
  )

  // Named, not just counted. An untagged type is invisible to every metric
  // here, and "2 appointment types aren't tagged" gives no clue which -- on
  // the live account the untagged ones were "Revision 1" and "Revisión 2",
  // which is precisely what the revision and retention figures are about, so
  // both read zero while the clinic ran revisions every week.
  const unclassifiedTypeNames = computed(() =>
    opts.types.value.filter((type) => !type.stage).map((type) => type.name).sort((a, b) => a.localeCompare(b)),
  )

  return {
    tiles,
    conversionToAdjustment,
    retentionToMaintenance,
    previousConversionToAdjustment,
    previousRetentionToMaintenance,
    retentionRate,
    pva,
    pvaPartsLabel,
    previousRangeLabel,
    trendLabels,
    trendRates,
    unclassifiedTypeNames,
  }
}

/** A tile's change against the month before, or null when there was nothing before. */
export function reportStatisticsDelta(current: number, previous: number): { pct: number; up: boolean } | null {
  if (previous === 0) return null
  const pct = Math.round(((current - previous) / previous) * 100)
  return { pct: Math.abs(pct), up: pct >= 0 }
}
