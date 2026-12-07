<script setup lang="ts">
import type { FilterOption } from '~/composables/useReportFilterOptions'

// `lockedTo`: the practitioner this viewer is limited to (reports_own_only,
// or dashboard_scope 'own'). The select is replaced by a plain label rather
// than disabled -- a disabled "All practitioners" list would suggest the
// others exist and are merely out of reach, and offering them would be the
// leak itself. The model is pinned too, so a page that forgot to start from
// the locked id still cannot show anyone else's figures.
// showClinic defaults to TRUE. Declared as a bare optional boolean it read
// as false whenever a page left it out -- Vue casts an absent boolean prop to
// false -- so the clinic filter never appeared on any report, although every
// report already filtered by it. Only the dashboard opts out.
const props = withDefaults(
  defineProps<{ practitioners: FilterOption[]; clinics: FilterOption[]; showClinic?: boolean; lockedTo?: string | null; moreActive?: boolean; moreHint?: string }>(),
  { showClinic: true, lockedTo: null, moreActive: false, moreHint: '' },
)
const practitionerId = defineModel<string>('practitionerId', { default: '' })
const clinicId = defineModel<string>('clinicId', { default: '' })
const t = useT()

// «Lujo y simplicidad» (7 Dec 2026): the practitioner is a text+▾ dropdown
// beside the period, and the clinic -- with anything else a report narrows
// by, passed in the #more slot -- goes under the funnel (ReportsMoreFilters).
// The funnel is only drawn when there is something to put in it.
const slots = useSlots()
const showClinicFilter = computed(() => props.showClinic && props.clinics.length > 1)
const practitionerOptions = computed(() => [{ value: '', label: t('All practitioners', 'Todos los profesionales') }, ...props.practitioners.map((p) => ({ value: p.id, label: p.name }))])
const clinicOptions = computed(() => [{ value: '', label: t('All clinics', 'Todas las clínicas') }, ...props.clinics.map((c) => ({ value: c.id, label: c.name }))])

watch(
  () => props.lockedTo,
  (locked) => {
    if (locked && practitionerId.value !== locked) practitionerId.value = locked
  },
  { immediate: true },
)
</script>

<template>
  <span v-if="lockedTo" data-cy="report-own-only" class="inline-flex h-8 items-center rounded-ctl px-2.5 text-[13px] font-normal text-ink-700 touch:h-11">
    {{ t('Only your own figures', 'Solo tus datos') }}
  </span>
  <UiTextSelect v-else v-model="practitionerId" :options="practitionerOptions" data-cy="report-practitioner-filter" :aria-label="t('Practitioner', 'Profesional')" />
  <ReportsMoreFilters
    v-if="showClinicFilter || slots.more"
    :active="!!clinicId || moreActive"
    :hint="[showClinicFilter ? t('clinic', 'clínica') : '', moreHint].filter(Boolean).join(', ')"
  >
    <label v-if="showClinicFilter" class="flex items-center justify-between gap-2 px-1 text-[12.5px] text-ink-muted2">
      {{ t('Clinic', 'Clínica') }}
      <UiTextSelect v-model="clinicId" :options="clinicOptions" data-cy="report-clinic-filter" :aria-label="t('Clinic', 'Clínica')" />
    </label>
    <slot name="more" />
  </ReportsMoreFilters>
</template>
