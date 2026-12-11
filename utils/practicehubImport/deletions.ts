import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'

// What PracticeHub says it deleted (2.0's deleted_entities, '/v3/deleted_entities'
// in the copy), and which of it to delete here.
//
// Before this, nothing looked: PracticeHub's lists simply stop naming a
// deleted record, and the Appointments step only ever reads what IS listed.
// So a visit deleted in PracticeHub after it was imported stayed a booking
// here, in the calendar, its reminders still going out. Absence from the
// Classic list could have said the same, but Classic is not a list to trust
// with absence -- it repeats records across pages, and a short read looks
// exactly like a deletion. A tombstone is PracticeHub saying so.
//
// PracticeHub's docs promise a tombstone only for what 2.0 deleted. A live
// read on 11 Dec 2026 found Classic's deletions there too, back to 2024, but
// nothing says every one is: silence proves nothing and is acted on not at
// all -- a visit with no tombstone stays as it was here, as before.
//
// A visit is deleted here only if QuiroFlow never acted on it, with the same
// test that keeps QuiroFlow's version against an update
// (utils/importAppointmentGuard.ts): still booked, not checked in, not moved
// here. One charged here (an invoice, a bono session) is left too:
// PracticeHub itself refuses to delete a visit with an invoice, so the charge
// is QuiroFlow's, and deleting the visit would strand it. Each of those is
// listed for a person to look at.

/** A row of 2.0's deleted_entities. */
export interface PHV3DeletedEntity {
  id: number
  entity_type: string
  entity_id: number | string
  patient_id?: number | string | null
  deleted_at?: string | null
}

/**
 * 'appointment' or 'patient' for the two kinds PracticeHub writes tombstones
 * for, null for anything else. A live read (11 Dec 2026) returned exactly
 * 'appointment' and 'patient'; the docs name the field but not its values,
 * so this still takes either number and any case, should that change.
 */
export function practiceHubTombstoneKind(entityType: string | null | undefined): 'appointment' | 'patient' | null {
  const word = String(entityType ?? '').toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '')
  return word === 'appointment' ? 'appointment' : word === 'patient' ? 'patient' : null
}

/** A visit here carrying a tombstoned PracticeHub id, and what was done at it here. */
export interface TombstonedVisit {
  id: string
  ref: string
  startsAt: string
  status: string
  rescheduled: boolean
  checkedInAt: string | null
  /** Has an invoice that is not void, or took a bono session. */
  chargedHere: boolean
}

export type DeletionKept = 'acted_here' | 'charged_here'

/**
 * Which tombstoned visits to delete here. `listedRefs` are the ids PracticeHub
 * still lists (its /appointments): a tombstone for one of them is not acted
 * on, whatever the reason. `adopted` are visits this same plan re-points to a
 * re-created appointment's new id -- the visit lives on under it.
 */
export function practiceHubDeletions(input: {
  visits: readonly TombstonedVisit[]
  listedRefs: ReadonlySet<string>
  adopted: ReadonlySet<string>
}): { remove: TombstonedVisit[]; kept: { visit: TombstonedVisit; reason: DeletionKept }[] } {
  const remove: TombstonedVisit[] = []
  const kept: { visit: TombstonedVisit; reason: DeletionKept }[] = []
  for (const v of input.visits) {
    if (input.listedRefs.has(v.ref) || input.adopted.has(v.id)) continue
    if (v.rescheduled || v.checkedInAt !== null || v.status !== 'booked') kept.push({ visit: v, reason: 'acted_here' })
    else if (v.chargedHere) kept.push({ visit: v, reason: 'charged_here' })
    else remove.push(v)
  }
  return { remove, kept }
}

const CHUNK = 200

/**
 * The visits here, not yet deleted, whose PracticeHub id has an appointment
 * tombstone -- with whether each was charged here. Scoped to the account by
 * hand: this runs with the service role.
 */
export async function tombstonedVisitsHere(supabase: SupabaseClient<Database>, accountId: string, refs: readonly string[]): Promise<TombstonedVisit[]> {
  const out: TombstonedVisit[] = []
  for (let i = 0; i < refs.length; i += CHUNK) {
    const { data, error } = await supabase
      .from('appointments')
      .select('id, external_reference, starts_at, status, rescheduled, checked_in_at')
      .eq('account_id', accountId)
      .is('deleted_at', null)
      .in('external_reference', refs.slice(i, i + CHUNK))
    if (error) throw new Error(`appointments: ${error.message}`)
    for (const a of data ?? []) {
      out.push({ id: a.id, ref: a.external_reference ?? '', startsAt: a.starts_at, status: a.status, rescheduled: !!a.rescheduled, checkedInAt: a.checked_in_at, chargedHere: false })
    }
  }
  const ids = out.map((v) => v.id)
  const charged = new Set<string>()
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK)
    const [invoices, sessions] = await Promise.all([
      supabase.from('invoices').select('appointment_id').eq('account_id', accountId).neq('status', 'void').in('appointment_id', slice),
      supabase.from('package_sessions').select('appointment_id').eq('account_id', accountId).in('appointment_id', slice),
    ])
    if (invoices.error) throw new Error(`invoices: ${invoices.error.message}`)
    if (sessions.error) throw new Error(`package_sessions: ${sessions.error.message}`)
    for (const r of [...(invoices.data ?? []), ...(sessions.data ?? [])]) if (r.appointment_id) charged.add(r.appointment_id)
  }
  for (const v of out) v.chargedHere = charged.has(v.id)
  return out
}
