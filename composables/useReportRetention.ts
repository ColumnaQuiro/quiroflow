// Reports → Retention, the read and the figures. The arithmetic was already
// shared (utils/retentionStats.ts); what each page still carried by hand was
// the read and the wiring on top of it -- which visits a practitioner's
// cohorts start from, which plans are theirs, win-back over the period, the
// stop reasons. The web (pages/reports/retention.vue) and the app
// (mobile/pages/reports/retention.vue) both take them from here now.
//
// Retention: do patients come back, and do they finish what they started.
//
//   1. Care plans left unfinished: plans with visits to go and nothing booked,
//      overdue on their own cadence (care_plan_continuity_alerts, the view
//      behind "Plans behind schedule").
//   2. By the month of the first visit: how many came back for a second, and
//      how many were still coming three and six months later.
//   3. By practitioner: how many visits left with the next one booked, and
//      how many came back within 30 days.
//   4. Win-back: of the patients someone reached out to, how many booked
//      within 30 days (winBackStats).
//   5. Why patients stopped: the reasons recorded in the period
//      (patient_care_stops, careStopCounts), by practitioner of the last
//      visit before they stopped.
//
// Every visit is read, not only the range's: "first visit" means the first
// ever, so a patient returning after a year is not counted as new. What a
// practitioner who sees only their own patients may read is what RLS gives
// them, as in every report.
//
// Relative imports, not `~/`: the mobile build reaches this file too.
import { computed, type Ref } from 'vue'
import { rangeBounds, type DateRange } from './useDateRangePresets'
import { DEFAULT_CLINIC_TIMEZONE } from '../utils/clinicClock'
import {
  careStopCounts,
  cohortRetention,
  rebookingByPractitioner,
  retentionPct,
  winBackStats,
  type CareStopRow,
  type RetentionVisit,
  type WinBackContact,
} from '../utils/retentionStats'

export interface ReportRetentionPlan {
  patient_id: string
  default_practitioner_id: string | null
  first_name: string | null
  last_name: string | null
  care_plan_name: string | null
  total_visits: number | null
  completed_in_plan: number
  last_appointment_at: string | null
  days_overdue: number
}

export interface ReportRetentionRows {
  visits: RetentionVisit[]
  plans: ReportRetentionPlan[]
  contacts: WinBackContact[]
  /**
   * contact_log is behind recalls_access; a role without it reads nothing,
   * and is shown nothing rather than "nobody contacted".
   */
  seesContacts: boolean
  stops: CareStopRow[]
}

/**
 * The four sources in one request (report_retention_rows), optionally for one
 * clinic. The visits and the contact log were each a page per thousand rows,
 * and the care stops waited for both. The plans, the contacts and the stops
 * each come back null if their own read failed, which is taken as a refused
 * select always was: no plans, no stops, and Win-back hidden. Throws when the
 * request itself fails, so the page can say so rather than show a clinic
 * where nobody came back.
 */
export async function readReportRetentionRows(supabase: any, clinicId: string | null): Promise<ReportRetentionRows> {
  const { data, error } = await supabase.rpc('report_retention_rows', { p_clinic_id: clinicId || null })
  if (error) throw error
  const rows = (data ?? {}) as {
    visits?: RetentionVisit[]
    plans?: ReportRetentionPlan[] | null
    contacts?: WinBackContact[] | null
    stops?: CareStopRow[] | null
  }
  return {
    visits: rows.visits ?? [],
    plans: rows.plans ?? [],
    contacts: rows.contacts ?? [],
    seesContacts: !!rows.contacts && rows.contacts.length > 0,
    stops: rows.stops ?? [],
  }
}

export function useReportRetention(opts: {
  visits: Ref<RetentionVisit[]>
  plans: Ref<ReportRetentionPlan[]>
  contacts: Ref<WinBackContact[]>
  stops: Ref<CareStopRow[]>
  range: Ref<DateRange>
  practitionerId: Ref<string>
  clinicId: Ref<string>
  /** Today; read once, when the page opens. A parameter for the tests. */
  now?: Date
}) {
  const now = opts.now ?? new Date()
  const bounds = computed(() => rangeBounds(opts.range.value))

  const cohorts = computed(() => {
    // Cohorts are about who a practitioner saw first.
    const practitioner = opts.practitionerId.value
    const firstBy = new Map<string, string | null>()
    for (const v of opts.visits.value) if (v.status === 'completed' && !firstBy.has(v.patient_id)) firstBy.set(v.patient_id, v.practitioner_id)
    const keep = practitioner ? opts.visits.value.filter((v) => firstBy.get(v.patient_id) === practitioner) : opts.visits.value
    return cohortRetention(keep, { from: bounds.value.from, to: bounds.value.to, now, timeZone: DEFAULT_CLINIC_TIMEZONE }).reverse()
  })

  // The practitioner filter narrows the visits the figures are about; who
  // came back is still read across every practitioner they saw since.
  const rebooking = computed(() => {
    const rows = rebookingByPractitioner(opts.visits.value, { from: bounds.value.from, to: bounds.value.to, now })
    return opts.practitionerId.value ? rows.filter((r) => r.practitionerId === opts.practitionerId.value) : rows
  })

  const totals = computed(() => {
    const c = cohorts.value
    const sum = (f: (r: (typeof c)[number]) => number) => c.reduce((s, r) => s + f(r), 0)
    const r = rebooking.value
    return {
      newPatients: sum((x) => x.patients),
      cameBack: retentionPct(sum((x) => x.cameBack), sum((x) => x.patients)),
      at90: retentionPct(sum((x) => x.at90?.still ?? 0), sum((x) => x.at90?.of ?? 0)),
      rebooked: retentionPct(r.reduce((s, x) => s + x.rebooked, 0), r.reduce((s, x) => s + x.visits, 0)),
    }
  })

  // With a practitioner chosen, the plans of their patients.
  const visiblePlans = computed(() =>
    opts.practitionerId.value ? opts.plans.value.filter((p) => p.default_practitioner_id === opts.practitionerId.value) : opts.plans.value,
  )
  const longGone = computed(() => visiblePlans.value.filter((p) => p.days_overdue > 30).length)

  // Win-back over the period, of a practitioner's own patients when one is
  // chosen, as the plans above. Bookings are the visits already read: any
  // appointment made after the contact counts, whoever it is with.
  const winBack = computed(() =>
    winBackStats(
      opts.practitionerId.value ? opts.contacts.value.filter((c) => c.default_practitioner_id === opts.practitionerId.value) : opts.contacts.value,
      opts.visits.value.map((v) => ({ patient_id: v.patient_id, created_at: v.created_at })),
      { from: bounds.value.from, to: bounds.value.to, now },
    ),
  )

  const stopCounts = computed(() =>
    careStopCounts(opts.stops.value, {
      from: bounds.value.from,
      to: bounds.value.to,
      practitionerId: opts.practitionerId.value || null,
      clinicId: opts.clinicId.value || null,
    }),
  )

  return { cohorts, rebooking, totals, visiblePlans, longGone, winBack, stopCounts }
}
