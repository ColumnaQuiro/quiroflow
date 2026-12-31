// What kind of visit each one was, counted the way a clinic counts its day:
// first visits, reports, revisions, adjustments and the adjustments given for
// free. By the type's stage (utils/appointmentTypes TYPE_STAGES), not its
// name, so "Ajuste" and "Ajuste familiar" are one figure.
//
// No `~` imports: the staff app auto-imports this directory too.
export type VisitTypeKey = 'first' | 'report' | 'revision' | 'adjustment' | 'free' | 'maintenance' | 'other'

const KEY_OF_STAGE: Record<string, VisitTypeKey> = {
  first_visit: 'first',
  first_visit_offer: 'first',
  report: 'report',
  revision: 'revision',
  adjustment: 'adjustment',
  maintenance: 'maintenance',
}
export const visitTypeKeyOf = (stage: string | null | undefined): VisitTypeKey => KEY_OF_STAGE[stage ?? ''] ?? 'other'

export interface TypedVisit {
  status: string
  appointment_types: { stage: string | null } | null
  invoices: { status: string; total_cents: number }[]
  package_sessions: { id: string }[]
}

/**
 * Charged, and charged nothing: its standing charges add up to 0 and no bono
 * session went on it. A visit with no charge yet is still to be charged, not
 * free; one on a bono was paid for when the bono was.
 */
export function wasFree(visit: TypedVisit): boolean {
  const standing = visit.invoices.filter((i) => i.status !== 'void')
  return standing.length > 0 && !visit.package_sessions.length && standing.reduce((sum, i) => sum + i.total_cents, 0) === 0
}

export interface VisitTally {
  /** Visits done, each under one key only: a free adjustment is not an adjustment too. */
  done: Record<VisitTypeKey, number>
  total: number
  /** First visits that did not turn up. */
  firstMissed: number
}

export function tallyVisits(visits: TypedVisit[]): VisitTally {
  const done: VisitTally['done'] = { first: 0, report: 0, revision: 0, adjustment: 0, free: 0, maintenance: 0, other: 0 }
  let total = 0
  let firstMissed = 0
  for (const visit of visits) {
    const key = visitTypeKeyOf(visit.appointment_types?.stage)
    if (visit.status === 'no_show' && key === 'first') firstMissed++
    if (visit.status !== 'completed') continue
    done[key === 'adjustment' && wasFree(visit) ? 'free' : key]++
    total++
  }
  return { done, total, firstMissed }
}

/** The rows a tally is shown as. Maintenance and the rest only when there are any, so the rows add up to the total. */
export function visitTypeRows(tally: VisitTally, t: (en: string, es: string) => string): { key: VisitTypeKey; label: string; n: number }[] {
  const rows: { key: VisitTypeKey; label: string }[] = [
    { key: 'first', label: t('First visits', 'Primeras visitas') },
    { key: 'report', label: t('Reports', 'Informes') },
    { key: 'revision', label: t('Revisions', 'Revisiones') },
    { key: 'adjustment', label: t('Adjustments', 'Ajustes') },
    { key: 'free', label: t('Free adjustments', 'Ajustes gratis') },
    { key: 'maintenance', label: t('Maintenance', 'Mantenimiento') },
    { key: 'other', label: t('Other visits', 'Otras visitas') },
  ]
  return rows.map((r) => ({ ...r, n: tally.done[r.key] })).filter((r) => r.n > 0 || (r.key !== 'maintenance' && r.key !== 'other'))
}

export interface HistoryVisit {
  id: string
  starts_at: string
  status: string
  appointment_types: { name: string; stage: string | null } | null
}
export interface VisitGroup {
  key: VisitTypeKey
  /** The clinic's own name for it, for a type with no stage. */
  name: string
  n: number
}

/**
 * Which one of its kind each visit done was, oldest first ("Ajuste 14"), and
 * how many of each there have been, most first. Only visits that happened
 * count: a no-show or a cancelled one takes no number.
 */
export function numberVisits(visits: HistoryVisit[]): { numbers: Record<string, number>; groups: VisitGroup[] } {
  const numbers: Record<string, number> = {}
  const groups = new Map<string, VisitGroup>()
  const done = visits.filter((v) => v.status === 'completed' && v.appointment_types).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
  for (const visit of done) {
    const key = visitTypeKeyOf(visit.appointment_types!.stage)
    const name = visit.appointment_types!.name
    const id = key === 'other' ? `other:${name}` : key
    let group = groups.get(id)
    if (!group) groups.set(id, (group = { key, name, n: 0 }))
    numbers[visit.id] = ++group.n
  }
  return { numbers, groups: [...groups.values()].sort((a, b) => b.n - a.n) }
}
