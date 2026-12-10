// The Patient Flow report's arithmetic (pages/reports/patient-flow.vue): how
// long a patient is in the clinic, and how punctually they arrive, from the
// arrival the front desk marks (checked_in_at) and the moment the visit is
// processed (completed_at, stamped by the database when it is closed).
//
// Until 6 Dec 2026 a visit had two more steps, "En consulta"
// (flow_with_practitioner_at) and "Pasa a cobro" (flow_checkout_at), and the
// report measured the wait, the delay and the session between them. Those
// steps are retired -- the arrival is the only one, as in PracticeHub -- but
// the visits marked with them keep their stamps and keep counting: in the
// stay (arrival -> out of the room, their checkout being when they left it)
// and in the wait / delay / session, which only they can measure.
//
// Pure, so the rules are pinned by tests/unit/patient-flow-stats.test.ts.
//
// A stamp is a button someone presses, so some are forgotten and pressed
// hours later, or out of order. A stage outside 0..MAX_STAGE_MINUTES is
// taken as such a slip and left out of that stage (not the whole visit), so
// one forgotten "checkout" at closing time does not turn the clinic's
// average session into an hour.
export const MAX_STAGE_MINUTES = 180

export interface FlowVisit {
  starts_at: string
  practitioner_id: string | null
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  /** When the visit was processed (20261206170841_appointments_completed_at.sql). */
  completed_at?: string | null
}

/**
 * stay: arrival -> processed (or, on a visit marked with the retired steps,
 * -> its checkout). arrival: minutes after the booked time they checked in.
 * wait / delay / session: only visits marked "En consulta" have them.
 */
export type FlowStage = 'stay' | 'wait' | 'delay' | 'session' | 'arrival'

/**
 * Whether a person marked the arrival, rather than the charge doing it.
 * Charging a visit nobody checked in stamps an arrival for it
 * (utils/completeVisit): the moment of the charge while the visit is on,
 * its booked start once it is over. Neither says when the patient walked
 * in, so neither is measured: an arrival within two minutes of the
 * processing, or exactly at the booked start with no other step marked.
 */
export function arrivalWasMarked(v: FlowVisit): boolean {
  if (!v.checked_in_at) return false
  const arrived = new Date(v.checked_in_at).getTime()
  if (v.completed_at && Math.abs(new Date(v.completed_at).getTime() - arrived) < 2 * 60_000) return false
  if (arrived === new Date(v.starts_at).getTime() && !v.flow_with_practitioner_at && !v.flow_checkout_at) return false
  return true
}

/** Minutes for each stage of one visit; null where it cannot be told. */
export function visitStages(v: FlowVisit): Record<FlowStage, number | null> {
  const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : null)
  const start = ms(v.starts_at)
  const arrived = arrivalWasMarked(v) ? ms(v.checked_in_at) : null
  const inRoom = ms(v.flow_with_practitioner_at)
  const out = ms(v.flow_checkout_at)
  const processed = ms(v.completed_at)
  const span = (a: number | null, b: number | null) => {
    if (a === null || b === null) return null
    const m = (b - a) / 60_000
    return m >= 0 && m <= MAX_STAGE_MINUTES ? m : null
  }
  // Delay: how long after the booked time they went in, never "negative
  // delay" -- seeing someone early is not the clinic running ahead.
  let delay: number | null = null
  if (start !== null && inRoom !== null) {
    const m = (inRoom - start) / 60_000
    if (m >= -MAX_STAGE_MINUTES && m <= MAX_STAGE_MINUTES) delay = Math.max(0, m)
  }
  // Arrival: minutes after the booked time they checked in (negative = early).
  let arrival: number | null = null
  if (start !== null && arrived !== null) {
    const m = (arrived - start) / 60_000
    if (Math.abs(m) <= MAX_STAGE_MINUTES) arrival = m
  }
  // Stay: in the clinic until they left the room for the desk (the retired
  // checkout), else until the visit was processed. Session: in the room
  // until they left it -- since the checkout step was retired (6 Dec 2026)
  // and «En consulta» came back on its own (10 Dec), until the visit was
  // processed.
  return { stay: span(arrived, out ?? processed), wait: span(arrived, inRoom), delay, session: span(inRoom, out ?? processed), arrival }
}

export type FlowBucket = { key: string; max: number }

export const FLOW_BUCKETS: readonly FlowBucket[] = [
  { key: '0-5', max: 5 },
  { key: '5-10', max: 10 },
  { key: '10-15', max: 15 },
  { key: '15-20', max: 20 },
  { key: '20+', max: Infinity },
]

/** A whole visit runs longer than a wait: its distribution in quarter hours. */
export const STAY_BUCKETS: readonly FlowBucket[] = [
  { key: '0-15', max: 15 },
  { key: '15-30', max: 30 },
  { key: '30-45', max: 45 },
  { key: '45-60', max: 60 },
  { key: '60+', max: Infinity },
]

/** The distribution's buckets for a stage. */
export function flowBuckets(stage: FlowStage): readonly FlowBucket[] {
  return stage === 'stay' ? STAY_BUCKETS : FLOW_BUCKETS
}

export interface StageSummary {
  /** Visits this stage could be measured for. */
  count: number
  average: number | null
  median: number | null
  /** Share of `count` in each bucket (flowBuckets), 0..1. */
  buckets: number[]
}

export function summariseFlowStage(values: number[], bucketsOf: readonly FlowBucket[] = FLOW_BUCKETS): StageSummary {
  if (!values.length) return { count: 0, average: null, median: null, buckets: bucketsOf.map(() => 0) }
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  const buckets = bucketsOf.map(() => 0)
  for (const v of values) {
    const i = bucketsOf.findIndex((b) => v < b.max)
    buckets[i === -1 ? bucketsOf.length - 1 : i]++
  }
  return {
    count: values.length,
    average: values.reduce((s, v) => s + v, 0) / values.length,
    median,
    buckets: buckets.map((n) => n / values.length),
  }
}

export interface FlowReport {
  /** Visits whose arrival somebody marked: the ones the flow was used for. */
  tracked: number
  stages: Record<FlowStage, StageSummary>
  /** Share of measured arrivals no later than 5 minutes after the booked time. */
  onTime: number | null
  /** Some visits were marked with the retired steps, so wait / delay / session have something to show. */
  formerSteps: boolean
  byPractitioner: { practitionerId: string | null; visits: number; stay: number | null; wait: number | null; delay: number | null; session: number | null }[]
}

export function flowReport(visits: FlowVisit[]): FlowReport {
  const tracked = visits.filter(arrivalWasMarked)
  const per = tracked.map((v) => ({ v, s: visitStages(v) }))
  const values = (stage: FlowStage, rows = per) => rows.map((r) => r.s[stage]).filter((m): m is number => m !== null)
  const summary = (stage: FlowStage, rows = per) => summariseFlowStage(values(stage, rows), flowBuckets(stage))
  const arrivals = values('arrival')
  const groups = new Map<string | null, typeof per>()
  for (const r of per) groups.set(r.v.practitioner_id, [...(groups.get(r.v.practitioner_id) ?? []), r])
  const stages = { stay: summary('stay'), wait: summary('wait'), delay: summary('delay'), session: summary('session'), arrival: summary('arrival') }
  return {
    tracked: tracked.length,
    stages,
    onTime: arrivals.length ? arrivals.filter((d) => d <= 5).length / arrivals.length : null,
    formerSteps: stages.wait.count + stages.delay.count + stages.session.count > 0,
    byPractitioner: [...groups.entries()]
      .map(([practitionerId, rows]) => ({
        practitionerId,
        visits: rows.length,
        stay: summary('stay', rows).average,
        wait: summary('wait', rows).average,
        delay: summary('delay', rows).average,
        session: summary('session', rows).average,
      }))
      .sort((a, b) => b.visits - a.visits),
  }
}

/** "4 min", "1 h 05 min", "–" -- minutes as the report shows them. */
export function formatFlowMinutes(m: number | null): string {
  if (m === null) return '–'
  const r = Math.round(m)
  if (Math.abs(r) < 60) return `${r} min`
  const sign = r < 0 ? '-' : ''
  const a = Math.abs(r)
  return `${sign}${Math.floor(a / 60)} h ${String(a % 60).padStart(2, '0')} min`
}
