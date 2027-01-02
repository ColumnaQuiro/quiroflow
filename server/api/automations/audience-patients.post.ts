import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { segmentAudience } from '~/server/utils/segmentAudience'
import { sanitizeAudienceRules } from '~/utils/audienceRules'
import { asAudienceRef, asAudienceRefs, asPatientIds } from '~/utils/automationAudience'
import {
  AUDIENCE_TAB_KEYS,
  asAudienceChannels,
  audienceFold,
  audienceRowInTab,
  audienceSearchMatches,
  reachChannel,
  type AudienceCounts,
  type AudiencePatientRow,
  type AudiencePatientsResponse,
  type AudienceReason,
  type AudienceTab,
} from '~/utils/automationAudienceList'
import { formatPhoneDisplay } from '~/utils/phone'

// Every patient behind a group send's "N patients match today", one page at
// a time -- "Ver pacientes" -- or all of them for the export.
//
// Who is in it is segmentAudience's answer, the very call segment-preview
// counts with, asked also for who its gates leave out (withLeftOut): so the
// "Lo recibirán" tab is always the number above it, and "Se quedan fuera"
// says why each of the rest is not.
//
// Counted with the service role, like the preview and the enrolment. The
// rows themselves -- names, contact, visits -- are read with the caller's
// own client, so nobody sees a patient here they could not open on the
// Patients page; anyone in the audience their scope hides is only counted
// (`hidden`). The export needs "Datos" (data_admin) besides "Comunicación y
// Growth": it is a file of patients' personal details that leaves the app.

const CHUNK = 200

async function inChunks<T>(ids: string[], read: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK))
  const out: T[] = []
  // A few at a time: a 5,000-patient audience is 25 reads, not 25 at once.
  for (let i = 0; i < chunks.length; i += 4) {
    const results = await Promise.all(chunks.slice(i, i + 4).map((c) => read(c)))
    for (const r of results) {
      // Thrown, not skipped: half a list shown as the whole of it is the
      // silent loss to avoid.
      if (r.error) throw createError({ statusCode: 500, statusMessage: r.error.message })
      out.push(...(r.data ?? []))
    }
  }
  return out
}

interface PatientRow {
  id: string
  first_name: string
  last_name: string | null
  email: string | null
  has_phone: boolean
  phone_search: string | null
  marketing_channels: string[] | null
  default_practitioner_id: string | null
  tags: string[] | null
}

interface LastVisit {
  patient_id: string
  starts_at: string
  appointment_type_id: string | null
}

export default defineEventHandler(async (event): Promise<AudiencePatientsResponse> => {
  const body = await readBody<{
    filters?: Record<string, unknown>
    /** The conditions, in place of `filters` once the editor wrote them. */
    rules?: unknown
    audience?: unknown
    exclude?: unknown
    patientIds?: unknown
    isMarketing?: boolean
    channels?: unknown
    tab?: string
    q?: string
    page?: number
    pageSize?: number
    export?: boolean
    include?: 'receive' | 'all'
  }>(event)
  const exporting = body?.export === true
  const { supabase, teamMember } = exporting
    ? await requireAllPermissions(event, ['communication_config', 'data_admin'])
    : await requirePermission(event, 'communication_config')
  const accountId = teamMember.account_id
  const service = serverSupabaseServiceRole<Database>(event)
  const isMarketing = body?.isMarketing === true
  const channels = asAudienceChannels(body?.channels)

  const audienceRef = asAudienceRef(body?.audience)
  const picked = asPatientIds(body?.patientIds)
  const audience = await segmentAudience(
    service,
    accountId,
    (body?.filters ?? {}) as never,
    isMarketing,
    { audience: audienceRef, exclude: asAudienceRefs(body?.exclude), patient_ids: picked, rules: sanitizeAudienceRules(body?.rules) },
    { withLeftOut: true },
  )
  const inReason: AudienceReason = audienceRef ? 'audience' : picked.length ? 'picked' : 'filters'
  const leftOut = new Map((audience.leftOut ?? []).map((l) => [l.id, l.reason]))
  const allIds = [...audience.ids, ...leftOut.keys()]

  // The caller's own reads from here on.
  const patients = await inChunks<PatientRow>(allIds, (chunk) =>
    supabase
      .from('patients')
      .select('id, first_name, last_name, email, has_phone, phone_search, marketing_channels, default_practitioner_id, tags')
      .eq('account_id', accountId)
      .in('id', chunk),
  )

  const base = patients.map((p) => {
    const gate = leftOut.get(p.id)
    return {
      p,
      name: `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim(),
      included: !gate,
      reason: (gate ?? inReason) as AudienceReason,
      channel: gate ? null : reachChannel({ hasPhone: p.has_phone, hasEmail: !!p.email?.trim(), marketing: p.marketing_channels }, { isMarketing, channels }),
    }
  })

  const counts = Object.fromEntries(AUDIENCE_TAB_KEYS.map((k) => [k, base.filter((r) => audienceRowInTab(r, k)).length])) as AudienceCounts
  const hidden = allIds.length - patients.length

  const tab: AudienceTab = (AUDIENCE_TAB_KEYS as readonly string[]).includes(body?.tab ?? '') ? (body!.tab as AudienceTab) : 'receive'
  const q = typeof body?.q === 'string' ? body.q.slice(0, 100) : ''
  const matching = base
    .filter((r) => (exporting ? body?.include === 'all' || r.included : audienceRowInTab(r, tab)))
    .filter((r) => exporting || audienceSearchMatches(q, { name: r.name, email: r.p.email, phoneSearch: r.p.phone_search }))
    .sort((a, b) => audienceFold(a.name).localeCompare(audienceFold(b.name), 'es') || a.p.id.localeCompare(b.p.id))

  const pageSize = Math.min(100, Math.max(10, Math.round(Number(body?.pageSize) || 25)))
  const pages = Math.max(1, Math.ceil(matching.length / pageSize))
  const page = Math.min(pages, Math.max(1, Math.round(Number(body?.page) || 1)))
  const shown = exporting ? matching : matching.slice((page - 1) * pageSize, page * pageSize)
  const ids = shown.map((r) => r.p.id)

  const [summary, practitioners, lastVisits, numbers, balances] = await Promise.all([
    // The Patients list's own Last visit / Next visit (deleted visits left out).
    inChunks<{ patient_id: string; last_visit_at: string | null; completed_count: number; next_visit_at: string | null }>(ids, (chunk) =>
      supabase.rpc('patient_list_visit_summary', { p_patient_ids: chunk }) as never,
    ),
    supabase
      .from('team_members')
      .select('id, full_name')
      .eq('account_id', accountId)
      .then((r) => (r.data ?? []) as { id: string; full_name: string | null }[]),
    // The type of the last completed visit: on screen only, a page at a time.
    !exporting && ids.length
      ? supabase
          .from('appointments')
          .select('patient_id, starts_at, appointment_type_id')
          .eq('account_id', accountId)
          .in('patient_id', ids)
          .eq('status', 'completed')
          .is('deleted_at', null)
          .order('starts_at', { ascending: false })
          .range(0, 4999)
          .then((r) => (r.data ?? []) as LastVisit[])
      : Promise.resolve([] as LastVisit[]),
    exporting
      ? inChunks<{ patient_id: string; number: string; country_code: string; is_whatsapp: boolean }>(ids, (chunk) =>
          supabase.from('patient_contact_numbers').select('patient_id, number, country_code, is_whatsapp').in('patient_id', chunk).order('created_at'),
        )
      : Promise.resolve([]),
    exporting
      ? inChunks<{ patient_id: string | null; balance_cents: number | null }>(ids, (chunk) =>
          supabase.from('patient_live_balances').select('patient_id, balance_cents').in('patient_id', chunk),
        )
      : Promise.resolve([]),
  ])

  const summaryBy = new Map(summary.map((s) => [s.patient_id, s]))
  const practitionerBy = new Map(practitioners.map((m) => [m.id, m.full_name]))
  const lastTypeIdBy = new Map<string, string | null>()
  for (const a of lastVisits) if (!lastTypeIdBy.has(a.patient_id)) lastTypeIdBy.set(a.patient_id, a.appointment_type_id)
  const typeIds = [...new Set([...lastTypeIdBy.values()].filter((x): x is string => !!x))]
  const typeNameBy = new Map<string, string>()
  if (typeIds.length) {
    const { data } = await supabase.from('appointment_types').select('id, name').in('id', typeIds)
    for (const ty of data ?? []) typeNameBy.set(ty.id, ty.name)
  }
  // The number a WhatsApp would go to: a WhatsApp one first, as the sends pick.
  const phoneBy = new Map<string, string>()
  for (const n of [...numbers].sort((a, b) => Number(b.is_whatsapp) - Number(a.is_whatsapp))) {
    if (!phoneBy.has(n.patient_id)) phoneBy.set(n.patient_id, formatPhoneDisplay(n.number, n.country_code))
  }
  const balanceBy = new Map(balances.map((b) => [b.patient_id, b.balance_cents]))

  const rows: AudiencePatientRow[] = shown.map((r) => {
    const s = summaryBy.get(r.p.id)
    const typeId = lastTypeIdBy.get(r.p.id)
    const row: AudiencePatientRow = {
      id: r.p.id,
      name: r.name,
      included: r.included,
      channel: r.channel,
      reason: r.reason,
      lastVisitAt: s?.last_visit_at ?? null,
      visits: s?.completed_count ?? 0,
      lastType: typeId ? (typeNameBy.get(typeId) ?? null) : null,
      nextVisitAt: s?.next_visit_at ?? null,
      practitioner: r.p.default_practitioner_id ? (practitionerBy.get(r.p.default_practitioner_id) ?? null) : null,
      marketing: r.p.marketing_channels ?? [],
    }
    if (exporting) {
      row.phone = phoneBy.get(r.p.id) ?? null
      row.email = r.p.email
      row.tags = r.p.tags ?? []
      row.balanceCents = balanceBy.get(r.p.id) ?? null
    }
    return row
  })

  return { counts, total: matching.length, page: exporting ? 1 : page, pageSize: exporting ? matching.length : pageSize, hidden, rows }
})
