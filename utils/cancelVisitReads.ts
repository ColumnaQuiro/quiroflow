import { prepaidVisitMoney } from './prepaidVisit'
import { waitlistEntryMatches } from './waitlistOffer'

/**
 * What a cancel step has to know before it cancels: the clinic's fee, money
 * paid ahead, a bono session already drawn on the visit, and who on the
 * waitlist the slot could go to. Read once for the web's step
 * (components/calendar/CancelStep.vue) and the app's (CancelVisitSheet),
 * which each had their own copy: the app's never looked for the session, so
 * a visit cancelled there kept it spent.
 *
 * Two kinds of "could not read it". `failed` is money: cancelling without
 * knowing would leave a payment or a session on a visit that never happens,
 * so the step does not offer to cancel. `waitlistFailed` only means nobody
 * can be named for the slot, which is no reason to hold a cancellation up.
 *
 * Value imports stay relative: inside the app `~` is mobile/.
 */
export interface CancelVisitSlot {
  id: string
  patient_id: string
  appointment_type_id: string | null
  practitioner_id: string | null
  starts_at: string
  ends_at: string
}
export interface CancelWaitingRow {
  id: string
  created_at: string
  appointment_type_id: string | null
  practitioner_id: string | null
  appointment_type_name: string | null
  practitioner_name: string | null
  preferred_time_from: string | null
  preferred_time_to: string | null
}
export interface CancelVisitReads {
  failed: boolean
  feeCents: number
  /** Settings > Waitlist: everyone who fits at once, the first to accept wins. */
  offerToAll: boolean
  prepaidCents: number
  prepaidStripeCents: number
  /** null when no session was drawn; the name is null when the bono has none to show. */
  bonoSession: { packageName: string | null } | null
  waitlistFailed: boolean
  /** Whoever fits the slot, in the order the server would offer it. */
  fitting: CancelWaitingRow[]
  /** The first few by entry id, only those this person may see. */
  names: Map<string, { first_name: string; last_name: string | null }>
}

/** How many of the queue are named on screen. */
const NAMED = 3

export async function readCancelVisit(
  supabase: any,
  visit: CancelVisitSlot,
  opts: { accountId: string; clinicId: string | null; canSeeMoney: boolean; timeZone?: string | null },
): Promise<CancelVisitReads> {
  const none = { data: null, error: null }
  const [account, waiting, prepaid, session, clinic, own] = await Promise.all([
    supabase.from('accounts').select('cancellation_fee_cents, waitlist_offer_mode').eq('id', opts.accountId).maybeSingle(),
    // The whole clinic's waitlist, oldest first, without who is on it: a
    // practitioner who sees only their own patients cannot read other
    // patients' waitlist rows, but the slot goes to whoever is first in line
    // all the same, so the match has to be made against everyone.
    opts.clinicId ? supabase.rpc('waitlist_waiting_in_clinic', { p_clinic_id: opts.clinicId }) : none,
    opts.canSeeMoney ? prepaidVisitMoney(supabase, visit.id) : { cents: 0, stripeCents: 0, failed: false },
    supabase.from('package_sessions').select('package_purchases(package_name)').eq('appointment_id', visit.id).maybeSingle(),
    // The hours an entry names are read on the clinic's clock, as the server reads them.
    opts.clinicId ? supabase.from('clinics').select('timezone').eq('id', opts.clinicId).maybeSingle() : none,
    // Their own place in the queue: the slot they are giving up is not offered to them.
    supabase.from('waitlist_entries').select('id, patient_id').eq('patient_id', visit.patient_id),
  ])

  const waitlistFailed = !!waiting.error || !!clinic.error
  // The same rule, in the same order, as offerNextWaitlistEntry -- so the
  // person named on screen is the person the server will offer it to.
  const slot = {
    appointmentTypeId: visit.appointment_type_id,
    practitionerId: visit.practitioner_id,
    startsAt: visit.starts_at,
    endsAt: visit.ends_at,
    timeZone: (clinic.data as { timezone: string | null } | null)?.timezone ?? opts.timeZone ?? null,
  }
  const ownIds = new Set(((own.data as { id: string; patient_id: string }[] | null) ?? []).filter((w) => w.patient_id === visit.patient_id).map((w) => w.id))
  const fitting = waitlistFailed ? [] : ((waiting.data as CancelWaitingRow[] | null) ?? []).filter((w) => !ownIds.has(w.id) && waitlistEntryMatches(w, slot))
  const ids = fitting.slice(0, NAMED).map((w) => w.id)
  // One that cannot be read is simply not named; it keeps its place.
  const named = ids.length ? await supabase.from('waitlist_entries').select('id, patients(first_name, last_name)').in('id', ids) : none
  const names: CancelVisitReads['names'] = new Map()
  for (const n of (named.data as { id: string; patients: { first_name: string; last_name: string | null } | null }[] | null) ?? []) if (n.patients) names.set(n.id, n.patients)

  const drawn = session.data as { package_purchases: { package_name: string } | null } | null
  return {
    failed: !!account.error || !!session.error || !!prepaid.failed,
    feeCents: account.data?.cancellation_fee_cents ?? 0,
    offerToAll: account.data?.waitlist_offer_mode === 'all_at_once',
    prepaidCents: prepaid.cents,
    prepaidStripeCents: prepaid.stripeCents,
    bonoSession: drawn ? { packageName: drawn.package_purchases?.package_name ?? null } : null,
    waitlistFailed,
    fitting,
    names,
  }
}
