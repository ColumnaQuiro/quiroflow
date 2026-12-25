<script setup lang="ts">
import { PATIENT_FILTER_LABELS } from '~/utils/automationFiltersToPatientFilters'
import { audienceConditionsText } from '~/utils/automationDescribe'
import type { PatientFilters } from '~/utils/patientFilters'
import type { AudienceSegmentDraft } from '~/composables/useAudiencePatients'
import type { PatientSegment } from '~/composables/usePatientSegments'

// "Cargar un segmento": start the group from one of the clinic's saved
// segments, either
//  - "Usar el segmento tal cual": the send is aimed at the segment (its
//    audience reference, as AudiencePicker sets), so it stays in step with
//    whatever the segment says when it goes out; or
//  - "Copiar sus condiciones": its filters become the send's own, to change
//    here without touching the segment. Conditions it was saved with come as
//    they are; the Patients page's own filters only when each has an equal
//    among an automation's, otherwise the screen names the ones that do not,
//    since copying the rest would widen the group.
//
// The segments are the ones the person can see (their own and the team's),
// read through their own client, with today's count beside each.

type Pair = readonly [string, string]
const emit = defineEmits<{ apply: [patch: AudienceSegmentDraft, segment: PatientSegment]; cancel: [] }>()
const t = useT()
const say = (p: Pair) => t(p[0], p[1])
const { segments, counts, loaded, failed, refresh } = usePatientSegments()
const load = () => refresh().catch(() => {})
onMounted(load)

const q = ref('')
const picked = ref<string | null>(null)
const mode = ref<'as_is' | 'copy'>('as_is')
const shown = computed(() => {
  const needle = audienceFold(q.value)
  return segments.value.filter((s) => !needle || audienceFold(s.name).includes(needle))
})
const selected = computed(() => segments.value.find((s) => s.id === picked.value) ?? null)
const copy = computed(() => (selected.value ? segmentConditionsPatch(selected.value) : null))
const copyBlocked = computed(() => !!copy.value && copy.value.unsupported.length > 0)
watch(copyBlocked, (blocked) => {
  if (blocked) mode.value = 'as_is'
})

const b = useBuilder()
function describe(filters: PatientFilters) {
  const keys = (Object.keys(filters) as (keyof PatientFilters)[]).filter((k) => !(k === 'clinic' && filters.clinic === 'all'))
  const parts = keys.map((k) => (k === 'rules' ? audienceConditionsText(t, filters.rules, b.lookup.value) : say(PATIENT_FILTER_LABELS[k])))
  return parts.length ? parts.join(' · ') : t('Every active patient', 'Todos los pacientes activos')
}
function apply() {
  const s = selected.value
  if (!s) return
  if (mode.value === 'copy' && copy.value && !copyBlocked.value) emit('apply', copy.value.patch, s)
  else emit('apply', segmentAsIsPatch(s), s)
}

const titleId = useId()
const MODE = 'flex items-start gap-2.5 rounded-ctl border p-3 text-left text-[13px] disabled:cursor-not-allowed disabled:opacity-50'
</script>

<template>
  <UiModal :title="t('Load a segment', 'Cargar un segmento')" size="lg" data-test="audience-load" @close="emit('cancel')">
    <p class="mb-3 text-[12.5px] text-ink-muted">{{ t('Start from a group you already have saved. The number is today\'s.', 'Parte de un grupo que ya tienes guardado. El número es el de hoy.') }}</p>
    <label class="flex h-9 items-center gap-2 rounded-ctl border border-line-control px-3 touch:h-11">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-muted" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
      <input v-model="q" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" :aria-label="t('Search segment', 'Buscar segmento')" :placeholder="t('Search segment', 'Buscar segmento')" class="min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none" data-test="audience-load-search" />
    </label>
    <div role="radiogroup" :aria-label="t('Segments', 'Segmentos')" class="-mx-2 my-2.5 flex max-h-[38dvh] min-h-[88px] flex-col gap-0.5 overflow-y-auto px-0.5">
      <p v-if="failed" class="px-2 py-3 text-[13px] text-danger-text">{{ t('The segments could not be loaded.', 'No se han podido cargar los segmentos.') }} <UiBtn variant="link" tone="inherit" class="ml-1 touch:min-h-11" data-test="audience-load-retry" @click="load">{{ t('Retry', 'Reintentar') }}</UiBtn></p>
      <p v-else-if="loaded && !segments.length" class="px-2 py-3 text-[13px] text-ink-muted">{{ t('No segments yet. Save the filters on the Patients page as a segment, or save these conditions as one.', 'Aún no hay segmentos. Guarda los filtros de Pacientes como segmento, o guarda estas condiciones como uno.') }}</p>
      <button
        v-for="s in shown"
        :key="s.id"
        type="button"
        role="radio"
        :aria-checked="picked === s.id"
        :data-test="`audience-load-segment-${s.id}`"
        class="flex w-full items-center gap-3 rounded-ctl border px-3 py-2.5 text-left text-[13px] touch:min-h-11"
        :class="picked === s.id ? 'border-brand-tintBorder bg-brand-tint' : 'border-transparent hover:bg-surface-subtle'"
        @click="picked = s.id"
      >
        <span class="h-[18px] w-[18px] shrink-0 rounded-full" :class="picked === s.id ? 'border-[5px] border-brand' : 'border-[1.5px] border-line-control'" aria-hidden="true" />
        <span class="min-w-0 flex-1">
          <span class="block font-normal text-ink-900">{{ s.name }}</span>
          <span class="block truncate text-[12.5px] text-ink-muted">{{ describe(s.filters) }} · {{ s.shared ? t('Team', 'Equipo') : t('Only you', 'Solo tú') }}</span>
        </span>
        <span class="tabular-nums text-[14px] font-normal text-ink-900">{{ counts[s.id] ?? '…' }}</span>
      </button>
    </div>
    <div class="flex flex-col gap-2">
      <span :id="`${titleId}-mode`" class="text-[13px] font-normal text-ink-900">{{ t('How to use it', 'Cómo usarlo') }}</span>
      <div role="radiogroup" :aria-labelledby="`${titleId}-mode`" class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button type="button" role="radio" :aria-checked="mode === 'as_is'" data-test="audience-load-as-is" :class="[MODE, mode === 'as_is' ? 'border-brand bg-brand-tint' : 'border-line bg-surface']" @click="mode = 'as_is'">
          <span class="mt-0.5 h-[18px] w-[18px] shrink-0 rounded-full" :class="mode === 'as_is' ? 'border-[5px] border-brand' : 'border-[1.5px] border-line-control'" aria-hidden="true" />
          <span>
            <span class="block font-normal text-ink-900">{{ t('Use the segment as it is', 'Usar el segmento tal cual') }}</span>
            <span class="text-[12.5px] text-ink-muted">{{ t('Always up to date: if someone changes the segment, it changes here too.', 'Siempre al día: si alguien cambia el segmento, cambia también aquí.') }}</span>
          </span>
        </button>
        <button type="button" role="radio" :aria-checked="mode === 'copy'" :disabled="copyBlocked" data-test="audience-load-copy" :class="[MODE, mode === 'copy' ? 'border-brand bg-brand-tint' : 'border-line bg-surface']" @click="mode = 'copy'">
          <span class="mt-0.5 h-[18px] w-[18px] shrink-0 rounded-full" :class="mode === 'copy' ? 'border-[5px] border-brand' : 'border-[1.5px] border-line-control'" aria-hidden="true" />
          <span>
            <span class="block font-normal text-ink-900">{{ t('Copy its conditions', 'Copiar sus condiciones') }}</span>
            <span class="text-[12.5px] text-ink-muted">{{ t('You change them here without touching the segment.', 'Las cambias aquí sin tocar el segmento.') }}</span>
          </span>
        </button>
      </div>
      <p v-if="copyBlocked && copy" class="rounded-ctl border border-warning-border bg-warning-bg px-3 py-2 text-[12.5px] leading-snug text-warning-text" data-test="audience-load-unsupported">
        {{ t('These conditions cannot be copied into an automation yet:', 'Estas condiciones aún no se pueden copiar a una automatización:') }}
        {{ copy.unsupported.map((k) => say(PATIENT_FILTER_LABELS[k as keyof PatientFilters])).join(', ') }}.
        {{ t('Use the segment as it is instead.', 'Usa el segmento tal cual.') }}
      </p>
    </div>
    <template #footer>
      <UiBtn @click="emit('cancel')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" data-test="audience-load-apply" :disabled="!selected" @click="apply">
        {{ selected ? t(`Load «${selected.name}»`, `Cargar «${selected.name}»`) : t('Load', 'Cargar') }}
      </UiBtn>
    </template>
  </UiModal>
</template>
