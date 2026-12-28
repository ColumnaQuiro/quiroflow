import { fetchByIds } from '~/composables/useFetchAllRows'
import { fullNameOf } from '~/utils/people'
import type { CollabMonth, CollabReserve } from '~/utils/collabMonth'

// ?month=YYYY-MM: the month's lines, people and bono reserve. An owner gets
// the clinic's; a collaborator their own lines and figures, and no reserve.
export default defineEventHandler(async (event) => {
  const { admin, teamMember, accountId } = await requireCollabAccess(event)
  const month = monthParam(getQuery(event).month)
  const { data, closedAt } = await loadCollabMonth(admin, accountId, month, await collabTimeZone(admin, accountId))

  const owner = teamMember.is_owner
  const lines = owner ? data.lines : data.lines.filter((l) => l.practitionerId === teamMember.id)
  const people = owner ? data.people : data.people.filter((p) => p.id === teamMember.id)
  const reserve: CollabReserve | null = owner ? data.reserve : null

  // A closed month keeps ids, never names, so an anonymised patient reads as
  // one here too.
  const ids = [...new Set([...lines.map((l) => l.patientId), ...(reserve?.pending.map((p) => p.patientId) ?? [])].filter((id): id is string => !!id))]
  const [patients, members] = await Promise.all([
    fetchByIds<{ id: string; first_name: string; last_name: string | null }>(ids, (chunk) => admin.from('patients').select('id, first_name, last_name').eq('account_id', accountId).in('id', chunk) as never),
    // Someone who has left since still has a name in the months they worked.
    admin.from('team_members').select('id, full_name').eq('account_id', accountId).in('id', people.map((p) => p.id).filter((id): id is string => !!id)),
  ])
  let claims = admin.from('patient_own_claims').select('patient_id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'pending')
  if (!owner) claims = claims.eq('team_member_id', teamMember.id)
  const { count: pendingOwn } = await claims
  // The proofs of a closed month can still arrive: what is missing is read now.
  const waiting = closedAt ? lines.flatMap((l) => l.missing.map((m) => m.paymentId)) : []
  const arrived = new Set((await fetchByIds<{ payment_id: string }>(waiting, (chunk) => admin.from('payment_receipts').select('payment_id').eq('account_id', accountId).in('payment_id', chunk) as never)).map((r) => r.payment_id))

  const out: Pick<CollabMonth, 'month' | 'lines' | 'people' | 'provisionPct'> & { reserve: CollabReserve | null } = {
    month,
    people,
    reserve,
    provisionPct: data.provisionPct,
    lines: arrived.size
      ? lines.map((l) => ({ ...l, missing: l.missing.filter((m) => !arrived.has(m.paymentId)), receipts: [...l.receipts, ...l.missing.filter((m) => arrived.has(m.paymentId)).map((m) => m.paymentId)] }))
      : lines,
  }
  return {
    ...out,
    owner,
    closedAt,
    plans: owner ? data.plans : {},
    pendingOwn: pendingOwn ?? 0,
    separateOwn: Object.fromEntries(people.filter((p) => p.id).map((p) => [p.id!, (data.plans[p.id!]?.own_pct ?? null) !== null])),
    patients: Object.fromEntries(patients.map((p) => [p.id, fullNameOf(p)])),
    members: Object.fromEntries((members.data ?? []).map((m) => [m.id, m.full_name])),
  }
})
