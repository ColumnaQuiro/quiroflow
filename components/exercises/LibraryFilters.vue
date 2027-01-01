<script setup lang="ts">
// The library's funnel (canvas «Ejercicios», 1 Jan 2027). The archive is a
// filter here rather than a tab of its own.
import { EXERCISE_EQUIPMENT_OPTIONS, EXERCISE_LEVEL_OPTIONS, EXERCISE_REGION_OPTIONS, exerciseLanguageLabel } from '~/utils/exerciseTranslations'
import { emptyLibraryFilters, libraryFilterCount, type LibraryFilters } from '~/utils/exerciseLibrary'

const props = defineProps<{ form: LibraryFilters; matchCount: number; archivedCount: number; /** Every language anything in the library is written in. */ languages: string[] }>()
const t = useT()
const count = computed(() => libraryFilterCount(props.form))
const any = computed(() => ({ value: '', label: t('Any', 'Cualquiera') }))
const facet = (options: { key: string; label: [string, string] }[]) => [any.value, ...options.map((o) => ({ value: o.key, label: t(o.label[0], o.label[1]) }))]
// In the viewer's own language: «Falta inglés», not «Falta English».
const { preference } = useLang()
const nameOf = (code: string) => new Intl.DisplayNames(uiLocaleTag(preference.value), { type: 'language' }).of(code) ?? exerciseLanguageLabel(code)
const matchLine = computed(() => (props.matchCount === 1 ? t('1 exercise', '1 ejercicio') : t(`${props.matchCount} exercises`, `${props.matchCount} ejercicios`)))
</script>

<template>
  <UiFilterPanel :label="t('Filter exercises', 'Filtrar ejercicios')" :count="count" :match-line="matchLine" cy="library-filters" @clear="Object.assign(form, emptyLibraryFilters())">
    <UiFilterRow :label="t('Zone', 'Zona')"><UiFilterOptions v-model="form.region" :label="t('Zone', 'Zona')" :options="facet(EXERCISE_REGION_OPTIONS)" cy="library-filter-region" /></UiFilterRow>
    <UiFilterRow :label="t('Equipment', 'Material')"><UiFilterOptions v-model="form.equipment" :label="t('Equipment', 'Material')" :options="facet(EXERCISE_EQUIPMENT_OPTIONS)" cy="library-filter-equipment" /></UiFilterRow>
    <UiFilterRow :label="t('Level', 'Nivel')"><UiFilterOptions v-model="form.level" :label="t('Level', 'Nivel')" :options="facet(EXERCISE_LEVEL_OPTIONS)" cy="library-filter-level" /></UiFilterRow>
    <UiFilterRow v-if="languages.length > 1" :label="t('Language', 'Idioma')">
      <UiFilterOptions v-model="form.missing" :label="t('Language', 'Idioma')" cy="library-filter-language" :options="[any, ...languages.map((c) => ({ value: c, label: t(`Missing ${nameOf(c)}`, `Falta ${nameOf(c)}`) }))]" />
    </UiFilterRow>
    <UiFilterRow :label="t('Video', 'Vídeo')">
      <UiFilterOptions v-model="form.video" :label="t('Video', 'Vídeo')" cy="library-filter-video" :options="[any, { value: 'with', label: t('With video', 'Con vídeo') }, { value: 'without', label: t('Without video', 'Sin vídeo') }]" />
    </UiFilterRow>
    <UiFilterRow :label="t('Patients', 'Lo tienen')">
      <UiFilterOptions
        v-model="form.use"
        :label="t('Patients', 'Lo tienen')"
        cy="library-filter-use"
        :options="[any, { value: 'now', label: t('Somebody now', 'Alguien ahora') }, { value: 'nobody', label: t('Nobody now', 'Nadie ahora') }, { value: 'never', label: t('Never assigned', 'Nunca asignado') }]"
      />
    </UiFilterRow>
    <UiFilterRow :label="t('Status', 'Estado')">
      <UiFilterOptions v-model="form.state" :label="t('Status', 'Estado')" :options="[{ value: 'active', label: t('In use', 'En uso'), cy: 'library-state-active' }, { value: 'archived', label: t('Archived', 'Archivados'), count: archivedCount, cy: 'library-state-archived' }]" />
      <UiInfoTip
        :text="
          t(
            'An archived exercise is not offered when assigning; patients who have it keep it. Only one never assigned and in no programme or schedule can be deleted.',
            'Un ejercicio archivado no se ofrece al asignar; quien lo tiene lo conserva. Solo se puede eliminar uno que nunca se ha asignado y no está en ningún programa ni pauta.',
          )
        "
      />
    </UiFilterRow>
  </UiFilterPanel>
</template>
