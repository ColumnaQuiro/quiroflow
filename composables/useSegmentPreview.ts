import type { InjectionKey } from 'vue'
import type { AutomationBuilder } from '~/composables/useAutomationBuilder'

// How many patients a group automation or a one-off send reaches today, kept
// in one place for the whole builder page: the entry node on the canvas, the
// count in the header and the entry node's panel all show the same number,
// from one request (POST /api/automations/segment-preview), re-asked 400 ms
// after the audience, its conditions (or old filters) or the marketing flag
// stop changing.
//
// Only a group has a population to count; an event automation ("an
// appointment is completed") has none, and `preview` stays null for it.

export interface SegmentPreview {
  count: number
  chosen?: number | null
  alreadyIn: number
  whatsapp: number
  email: number
  /** How many a message gets to on each channel: with the details for it and, for marketing, consent. */
  reach: { whatsapp: number; email: number; any: number }
  sample: { id: string; name: string }[]
  /** Left after each row of the conditions' "all of these" block, for the "quedan N" beside it. */
  cumulativeRules?: number[]
}

export function useSegmentPreview(b: AutomationBuilder) {
  const preview = ref<SegmentPreview | null>(null)
  const previewing = ref(false)
  /** "Specific patients" chosen with nobody picked yet: nobody, not everyone. Set by the entry panel. */
  const nobodyChosen = ref(false)

  const rule = computed(() => b.draft.value.rule)
  const isGroup = computed(() => rule.value.trigger.subject === 'group')

  async function refresh() {
    if (!isGroup.value || !b.loaded.value) {
      preview.value = null
      return
    }
    const segment = rule.value.segment
    if (nobodyChosen.value && !segment?.patient_ids?.length) {
      preview.value = { count: 0, chosen: null, alreadyIn: 0, whatsapp: 0, email: 0, reach: { whatsapp: 0, email: 0, any: 0 }, sample: [] }
      return
    }
    previewing.value = true
    try {
      preview.value = await useStaffFetch<SegmentPreview>('/api/automations/segment-preview', {
        method: 'POST',
        body: {
          filters: segment?.filters ?? {},
          rules: segment?.rules ?? null,
          cumulative: !!segment?.rules?.all?.length,
          audience: segment?.audience ?? null,
          exclude: segment?.exclude ?? [],
          patientIds: segment?.patient_ids ?? [],
          isMarketing: rule.value.is_marketing,
          ruleId: b.ruleId.value,
          entryMode: rule.value.entry_mode,
        },
      })
    } catch {
      preview.value = null
    } finally {
      previewing.value = false
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  watch(
    () => [
      b.loaded.value,
      isGroup.value,
      JSON.stringify(rule.value.segment?.filters ?? {}),
      JSON.stringify(rule.value.segment?.rules ?? null),
      JSON.stringify(rule.value.segment?.audience ?? null),
      JSON.stringify(rule.value.segment?.exclude ?? []),
      JSON.stringify(rule.value.segment?.patient_ids ?? []),
      rule.value.is_marketing,
      nobodyChosen.value,
    ],
    () => {
      clearTimeout(timer)
      timer = setTimeout(refresh, 400)
    },
    { immediate: true },
  )
  onScopeDispose(() => clearTimeout(timer))

  return { preview, previewing, nobodyChosen, isGroup, refresh }
}

export type SegmentPreviewState = ReturnType<typeof useSegmentPreview>
export const SEGMENT_PREVIEW_KEY: InjectionKey<SegmentPreviewState> = Symbol('segment-preview')

/** The page's count, or null outside the builder page (the People tab's read-only canvas). */
export function useSharedSegmentPreview(): SegmentPreviewState | null {
  return inject(SEGMENT_PREVIEW_KEY, null)
}
