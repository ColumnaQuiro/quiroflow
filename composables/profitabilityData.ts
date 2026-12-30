import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import { currentContract, type StaffContract } from '../utils/staffContracts'
import type { ProfitInput } from '../utils/staffProfitability'
import { workdaysOf, workdayMonthBounds, type WorkEntry } from '../utils/workday'
import { fetchAllRows } from './useFetchAllRows'
import { loadPayMonth } from './usePayMonth'

// What Reports > Profitability is worked out from (utils/staffProfitability.ts),
// read the same way by the web's report and the app's.
export interface ProfitabilityMonth {
  input: ProfitInput
  /** Coste empresa typed in for the month, by team member. */
  costs: Map<string, number>
}

/** Throws when any of it cannot be read. `month` is YYYY-MM. */
export async function loadProfitabilityMonth(
  supabase: SupabaseClient<Database>,
  accountId: string,
  month: string,
  timeZone: string,
  opts?: Parameters<typeof loadPayMonth>[3],
): Promise<ProfitabilityMonth> {
  const { first, last } = workdayMonthBounds(month)
  const [pay, c, con, entries] = await Promise.all([
    loadPayMonth(supabase, month, timeZone, opts),
    supabase.from('staff_monthly_costs').select('team_member_id, cost_cents').eq('account_id', accountId).eq('month', first),
    supabase.from('staff_contracts').select('id, team_member_id, employment_type, modality, starts_on, ends_on, weekly_hours, job_title, convenio, created_at').eq('account_id', accountId),
    // Paged: a dozen people clocking four times a day pass 1,000 in a month.
    fetchAllRows<WorkEntry & { team_member_id: string }>((f, t) =>
      supabase.from('time_entries').select('id, team_member_id, kind, at, work_date').eq('account_id', accountId).is('superseded_by', null).gte('work_date', first).lte('work_date', last).order('at').order('id').range(f, t) as never,
    ),
  ])
  // Contracts too: without them everyone reads as an employee, and the cost
  // column offers to type a coste empresa for an autónomo.
  const refused = c.error ?? con.error
  if (refused) throw refused
  const costs = new Map(((c.data as { team_member_id: string; cost_cents: number }[] | null) ?? []).map((r) => [r.team_member_id, Number(r.cost_cents)]))
  const byMember = new Map<string, StaffContract[]>()
  for (const k of (con.data as StaffContract[] | null) ?? []) byMember.set(k.team_member_id, [...(byMember.get(k.team_member_id) ?? []), k])
  const employmentType = new Map<string, string>([...byMember].map(([id, list]) => [id, currentContract(list, last)?.employment_type ?? 'employee']))
  const minutesClocked = new Map<string, number>()
  for (const id of new Set(entries.map((e) => e.team_member_id))) minutesClocked.set(id, workdaysOf(entries.filter((e) => e.team_member_id === id)).reduce((s, d) => s + d.workedMinutes, 0))
  return { input: { members: pay.members, employmentType, plans: pay.plans, facts: pay.facts, costs, minutesClocked }, costs }
}

/** Types in, or with `cents` null clears, what someone cost the clinic in a month. */
export function saveStaffMonthlyCost(supabase: SupabaseClient<Database>, { accountId, teamMemberId, month, cents }: { accountId: string; teamMemberId: string; month: string; cents: number | null }) {
  const first = `${month}-01`
  return cents === null
    ? supabase.from('staff_monthly_costs').delete().eq('team_member_id', teamMemberId).eq('month', first)
    : supabase.from('staff_monthly_costs').upsert({ account_id: accountId, team_member_id: teamMemberId, month: first, cost_cents: cents, updated_at: new Date().toISOString() })
}
