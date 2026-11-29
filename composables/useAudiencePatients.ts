import type { AudienceRef } from '~/utils/automationAudience'
import type { AudienceChannel, AudiencePatientRow, AudiencePatientsResponse, AudienceTab } from '~/utils/automationAudienceList'
import { automationFiltersToPatientFilters, patientFiltersToAutomationFilters } from '~/utils/automationFiltersToPatientFilters'
import type { PatientSegment } from '~/composables/usePatientSegments'
import { legacyFiltersToRules, rulesToLegacyFilters, segmentConditions, type AudienceRules } from '~/utils/audienceRules'

// The audience tools of a group send -- "Ver pacientes", "Exportar",
// "Guardar como segmento", "Cargar un segmento" -- over the rule's draft
// segment. Nothing here writes the rule: what a tool changes comes back as a
// patch for the caller to hand to the builder (setSegment / updateRule), so
// these work wherever the audience is edited.

/** What a group send's `segment` holds that says who it reaches. */
export interface AudienceSegmentDraft {
  filters?: Record<string, unknown> | null
  /** The conditions; once present they, not `filters`, say who it reaches. */
  rules?: AudienceRules | null
  audience?: AudienceRef | null
  exclude?: AudienceRef[] | null
  patient_ids?: string[] | null
}

export interface AudienceSource {
  segment: AudienceSegmentDraft
  isMarketing: boolean
  /** The flow's message channels, in the order a patient is tried on them; both when unknown. */
  channels?: AudienceChannel[]
}

export function useAudiencePatients(source: MaybeRefOrGetter<AudienceSource>) {
  const body = () => {
    const s = toValue(source)
    return {
      filters: s.segment.filters ?? {},
      rules: s.segment.rules ?? null,
      audience: s.segment.audience ?? null,
      exclude: s.segment.exclude ?? [],
      patientIds: s.segment.patient_ids ?? [],
      isMarketing: s.isMarketing,
      channels: s.channels,
    }
  }

  /** One page of the list, for one tab and search. */
  function fetchPage(opts: { tab: AudienceTab; q: string; page: number; pageSize?: number }) {
    return useStaffFetch<AudiencePatientsResponse>('/api/automations/audience-patients', {
      method: 'POST',
      body: { ...body(), tab: opts.tab, q: opts.q, page: opts.page, pageSize: opts.pageSize ?? 25 },
    })
  }

  /** Everyone, for the export: the recipients, or them and whoever is left out. */
  async function fetchForExport(include: 'receive' | 'all'): Promise<AudiencePatientRow[]> {
    const res = await useStaffFetch<AudiencePatientsResponse>('/api/automations/audience-patients', {
      method: 'POST',
      body: { ...body(), export: true, include },
    })
    return res.rows
  }

  /**
   * The group's conditions as a saved segment's filters, and which cannot go:
   * the conditions into the old filters where one says the same
   * (rulesToLegacyFilters), and those into a segment's. `unsupported` holds
   * old filter keys; `unsupportedConditions` the field names of conditions
   * that have no old filter at all; `automationFilters` the old filters
   * themselves, for the save dialog.
   */
  const asSegmentFilters = computed(() => {
    const segment = toValue(source).segment
    if (!segment.rules) return { ...automationFiltersToPatientFilters(segment.filters ?? {}), automationFilters: (segment.filters ?? {}) as Record<string, unknown>, unsupportedConditions: [] as string[] }
    const { filters, unconverted } = rulesToLegacyFilters(segmentConditions(segment).rules)
    return { ...automationFiltersToPatientFilters(filters), automationFilters: filters, unsupportedConditions: [...new Set(unconverted.map((c) => c.field))] }
  })

  return { fetchPage, fetchForExport, asSegmentFilters }
}

/** "Usar el segmento tal cual": the send is aimed at the segment, kept in step with it. */
export function segmentAsIsPatch(segment: Pick<PatientSegment, 'id'>): AudienceSegmentDraft {
  return { audience: { kind: 'segment', id: segment.id }, exclude: [], patient_ids: [] }
}

/** "Copiar sus condiciones": the segment's filters as the send's own, and what could not come. */
export function segmentConditionsPatch(segment: Pick<PatientSegment, 'filters'>): { patch: AudienceSegmentDraft; unsupported: string[] } {
  const { filters, unsupported } = patientFiltersToAutomationFilters(segment.filters)
  // As conditions, which is what the editor shows and writes.
  return { patch: { filters: {}, rules: legacyFiltersToRules(filters).rules, audience: null, exclude: [], patient_ids: [] }, unsupported }
}
