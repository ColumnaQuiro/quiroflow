<script setup lang="ts">
import { FILTERS, say as sayPair } from '~/utils/automationCatalog'
import { audienceFieldDef } from '~/utils/audienceRules'
import type { AudienceChannel } from '~/utils/automationAudienceList'
import type { AudienceSegmentDraft } from '~/composables/useAudiencePatients'
import type { PatientSegment } from '~/composables/usePatientSegments'

// The audience tools of a group send: see every patient, export them, save
// the conditions as a segment, or start from a saved one. Takes the rule's
// draft segment and hands back what changes as a patch (`update`), so it can
// sit wherever the audience is edited without knowing the builder.
//
// With `bare` it draws no buttons of its own -- only the dialogs and the
// "cannot be saved" notice -- and the caller opens them through the exposed
// `open()`: the entry node's panel (TriggerPanel) puts them in its own
// audience toolbar.

const props = defineProps<{
  segment: AudienceSegmentDraft
  isMarketing: boolean
  /** The flow's message channels; both when unknown. */
  channels?: AudienceChannel[]
  /** Today's count, from segment-preview, when the caller already has it. */
  count?: number | null
  /** Only the dialogs; the caller's own buttons call `open()`. */
  bare?: boolean
}>()
const emit = defineEmits<{ update: [patch: AudienceSegmentDraft] }>()
const t = useT()

const source = computed(() => ({ segment: props.segment, isMarketing: props.isMarketing, channels: props.channels }))
const { asSegmentFilters } = useAudiencePatients(source)
// "Patients who…": aimed at neither a list nor people chosen by hand.
const byFilters = computed(() => !props.segment.audience && !(props.segment.patient_ids ?? []).length)

const open = ref<'table' | 'export' | 'save' | 'load' | null>(null)
const fromTable = ref(false)
const unsupportedShown = ref(false)
const unsupportedLabels = computed(() => [
  ...asSegmentFilters.value.unsupported.map((k) => FILTERS.find((f) => f.key === k)).filter((f) => !!f).map((f) => sayPair(t, f.label)),
  ...asSegmentFilters.value.unsupportedConditions.map((field) => audienceFieldDef(field)).filter((f) => !!f).map((f) => sayPair(t, f.label)),
])
watch(() => JSON.stringify([props.segment.filters ?? {}, props.segment.rules ?? null]), () => (unsupportedShown.value = false))

function openExport(fromList: boolean) {
  fromTable.value = fromList
  open.value = 'export'
}
function closeExport() {
  open.value = fromTable.value ? 'table' : null
}
function startSave() {
  if (asSegmentFilters.value.unsupported.length || asSegmentFilters.value.unsupportedConditions.length) unsupportedShown.value = true
  else open.value = 'save'
}
/** For a caller with its own buttons (`bare`). */
function openTool(tool: 'table' | 'export' | 'save' | 'load') {
  if (tool === 'save') startSave()
  else if (tool === 'export') openExport(false)
  else open.value = tool
}
defineExpose({ open: openTool, byFilters })
function saved(segment: PatientSegment, linked: boolean) {
  open.value = null
  if (linked) emit('update', segmentAsIsPatch(segment))
}
function loaded(patch: AudienceSegmentDraft) {
  open.value = null
  emit('update', patch)
}
const BTN = 'text-[12.5px] font-semibold text-brand-text underline-offset-2 hover:underline touch:min-h-11'
</script>

<template>
  <div class="flex flex-col gap-1.5" data-test="audience-tools">
    <div v-if="!bare" class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <button type="button" :class="BTN" data-test="audience-view" @click="open = 'table'">{{ t('See the patients', 'Ver los pacientes') }}</button>
      <button type="button" :class="BTN" data-test="audience-export-open" @click="openExport(false)">{{ t('Export', 'Exportar') }}</button>
      <button v-if="byFilters" type="button" :class="BTN" data-test="audience-save" @click="startSave">{{ t('Save as segment', 'Guardar como segmento') }}</button>
      <button type="button" :class="BTN" data-test="audience-load-open" @click="open = 'load'">{{ t('Load a segment', 'Cargar un segmento') }}</button>
    </div>
    <p v-if="unsupportedShown && unsupportedLabels.length" class="rounded-ctl border border-warning-border bg-warning-bg px-3 py-2 text-[12.5px] leading-snug text-warning-text" data-test="audience-save-unsupported">
      {{ t('This condition cannot be saved as a segment yet:', 'Esta condición aún no se puede guardar como segmento:') }}
      <strong>{{ unsupportedLabels.join(', ') }}</strong>.
      {{ t('Remove it to save the rest, or keep it here in the automation.', 'Quítala para guardar el resto, o mantenla aquí en la automatización.') }}
    </p>

    <AutomationsAudienceTable v-if="open === 'table'" :source="source" @close="open = null" @export="openExport(true)" />
    <AutomationsAudienceExportDialog v-if="open === 'export'" :source="source" @close="closeExport" />
    <AutomationsAudienceSaveSegment v-if="open === 'save'" :filters="asSegmentFilters.automationFilters" :count="count" @saved="saved" @cancel="open = null" />
    <AutomationsAudienceLoadSegment v-if="open === 'load'" @apply="loaded" @cancel="open = null" />
  </div>
</template>
