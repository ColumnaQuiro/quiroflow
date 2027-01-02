import type { AudienceRef } from '~/utils/automationAudience'
import type { AudienceChannel, AudiencePatientRow, AudiencePatientsResponse, AudienceTab } from '~/utils/automationAudienceList'
import { automationFiltersToPatientFilters, patientFiltersToAutomationFilters } from '~/utils/automationFiltersToPatientFilters'
import type { PatientSegment } from '~/composables/usePatientSegments'
import { legacyFiltersToRules, normalizeGroups, segmentConditions, type AudienceRules } from '~/utils/audienceRules'
import type { FilterKey } from '~/utils/automationCatalog'
import { normalizeFilters } from '~/utils/patientFilters'

// The audience tools of a group send -- "Ver pacientes", "Exportar",
// "Guardar como segmento", "Cargar un segmento" -- over the rule's draft
// segment. Nothing here writes the rule: what a tool changes comes back as a
// patch for the caller to hand to the builder (setSegment / updateRule), so
// these work wherever the audience is edited.

/** What a group send's `segment` holds that says who it reaches. */
export interface AudienceSegmentDraft {
  /** "Everyone", chosen on purpose (DraftRule.segment.everyone). */
  everyone?: boolean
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
   * The group's conditions as a saved segment's filters, and what cannot go.
   * Conditions go as they are (`rules`, which patients_matching answers with
   * the same evaluator as the send), across every location like the send
   * itself, so nothing is refused. Only a send still on the old filters with
   * one that has no condition yet (`unconverted`, shown in the old editor)
   * goes through the old translation, which names what it cannot carry:
   * `unsupported` holds those filter keys.
   */
  const asSegmentFilters = computed(() => {
    const segment = toValue(source).segment
    const { rules, unconverted } = segmentConditions(segment)
    if (unconverted.length) return automationFiltersToPatientFilters(segment.filters ?? {})
    return { filters: normalizeFilters({ clinic: 'all', rules }), unsupported: [] as FilterKey[] }
  })

  return { fetchPage, fetchForExport, asSegmentFilters }
}

/** "Usar el segmento tal cual": the send is aimed at the segment, kept in step with it. */
export function segmentAsIsPatch(segment: Pick<PatientSegment, 'id'>): AudienceSegmentDraft {
  return { audience: { kind: 'segment', id: segment.id }, exclude: [], patient_ids: [] }
}

/**
 * "Copiar sus condiciones": the segment's filters as the send's own
 * conditions, and what could not come. Conditions it was saved with come
 * across as they are; the Patients page's own filters beside them, where an
 * automation has an equal, join "all of these".
 */
export function segmentConditionsPatch(segment: Pick<PatientSegment, 'filters'>): { patch: AudienceSegmentDraft; unsupported: string[] } {
  const { rules: saved, ...rest } = segment.filters
  const { filters, unsupported } = patientFiltersToAutomationFilters(rest)
  const fromFilters = legacyFiltersToRules(filters).rules
  const rules: AudienceRules = saved ? { ...saved, all: [...saved.all, ...fromFilters.all] } : fromFilters
  return { patch: { filters: {}, rules: normalizeGroups(rules), audience: null, exclude: [], patient_ids: [] }, unsupported }
}
