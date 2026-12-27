import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import { leadReach } from '../utils/leadReach'
import type { LeadsReportLead } from '../utils/leadsReport'
import { rangeBounds, type DateRange } from './useDateRangePresets'
import { fetchAllRows } from './useFetchAllRows'

// The rows behind Reports > Leads, read the same way by the web's report and
// the app's; the arithmetic on them is utils/leadsReport.ts.

function chunk<T>(list: T[], size = 200): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size))
}

type LeadRow = {
  id: string
  created_at: string
  full_name: string
  stage: string
  furthest_stage: string | null
  source: string | null
  clinic_id: string | null
  owner_team_member_id: string | null
  ai_state: string | null
  estimated_value_cents: number | null
}

/** The period's leads, with how far each one got. */
export async function loadLeadsReportLeads(supabase: SupabaseClient<Database>, accountId: string, period: DateRange): Promise<LeadsReportLead[]> {
  const { from, to } = rangeBounds(period)
  const [rows, progress] = await Promise.all([
    fetchAllRows<LeadRow>((f, tt) =>
      supabase
        .from('leads')
        .select('id, created_at, full_name, stage, furthest_stage, source, clinic_id, owner_team_member_id, ai_state, estimated_value_cents')
        .is('deleted_at', null)
        .gte('created_at', from.toISOString())
        .lte('created_at', to.toISOString())
        .order('id')
        .range(f, tt),
    ),
    fetchAllRows((f, tt) =>
      supabase
        .rpc('growth_lead_report', { p_account_id: accountId, p_since: from.toISOString(), p_until: to.toISOString() })
        .order('lead_id')
        .range(f, tt),
    ),
  ])
  const attribution = (
    await Promise.all(
      chunk(rows.map((r) => r.id)).map(async (ids) => {
        const { data, error } = await supabase.from('lead_attribution').select('lead_id, campaign, audience').in('lead_id', ids)
        if (error) throw error
        return data ?? []
      }),
    )
  ).flat()
  const progressById = new Map(progress.map((p) => [p.lead_id, p]))
  const attributionById = new Map(attribution.map((a) => [a.lead_id, a]))
  return rows.map((l) => {
    const p = progressById.get(l.id)
    const a = attributionById.get(l.id)
    return {
      id: l.id,
      at: Date.parse(l.created_at),
      name: l.full_name,
      stage: l.stage,
      furthestStage: l.furthest_stage,
      source: l.source,
      clinicId: l.clinic_id,
      ownerId: l.owner_team_member_id,
      aiHandled: !!l.ai_state && l.ai_state !== 'none',
      estimatedValueCents: l.estimated_value_cents,
      campaign: a?.campaign?.trim() || null,
      adSet: a?.audience?.trim() || null,
      reached: leadReach(l.furthest_stage, p),
      appointmentDue: !!p?.appointment_due,
      firstContactAt: p?.first_contact_at ? Date.parse(p.first_contact_at) : null,
      firstAppointmentAt: p?.first_appointment_at ? Date.parse(p.first_appointment_at) : null,
      firstAppointmentAttended: p?.first_appointment_attended ?? null,
    }
  })
}
