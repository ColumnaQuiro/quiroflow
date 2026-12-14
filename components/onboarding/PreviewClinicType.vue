<script setup lang="ts">
// The clinic-type step's panel, "This is how your QuiroFlow starts": a day of
// the diary under the visit names and professions of the kinds ticked, and
// what comes switched on for them. Redrawn as boxes are ticked, so the
// question answers itself without any text to read. The people in it are
// invented.
import { CLINIC_TYPE_PROFILES, clinicTypeModules, orderedClinicTypes } from '~/utils/clinicTypes'

const props = defineProps<{ picked: string[] }>()

const t = useT()
const { preference } = useLang()

const keys = computed(() => orderedClinicTypes(props.picked))
const profiles = computed(() => keys.value.map((k) => CLINIC_TYPE_PROFILES[k]))

// German capitalises its nouns; the other three lower-case all but the first.
const eyebrow = computed(() => {
  if (!profiles.value.length) return t('Tick one or more', 'Marca una o varias')
  const labels = profiles.value.map((p, i) => {
    const label = t(p.label.en, p.label.es)
    return i === 0 || preference.value === 'de' ? label : label.toLocaleLowerCase()
  })
  return new Intl.ListFormat(t('en-GB', 'es-ES'), { type: 'conjunction' }).format(labels)
})

// Two visits at most: one per distinct visit word, so physiotherapy and
// nutrition show a "Sesión" and a "Consulta" rather than two of the first.
// A list, not an [en, es] pair: the same invented people in every language.
const PEOPLE = 'Lucía Ferrer|Marc Soler'.split('|')
const visits = computed(() => {
  const list = profiles.value.length ? profiles.value : [CLINIC_TYPE_PROFILES.other]
  const seen = new Set<string>()
  return list
    .filter((p) => (seen.has(p.visit.es) ? false : (seen.add(p.visit.es), true)))
    .slice(0, 2)
    .map((p, i) => ({ time: i === 0 ? '09:00' : '10:00', visit: t(p.visit.en, p.visit.es), who: `${PEOPLE[i]} · ${t(p.professional.en, p.professional.es)}` }))
})

const modules = computed(() => clinicTypeModules(keys.value))
</script>

<template>
  <OnboardingPreview :eyebrow="eyebrow" :title="t('This is how your QuiroFlow starts', 'Así empezará tu QuiroFlow')">
    <OnboardingPreviewFragment>
      <div class="flex items-center justify-between border-b border-line-divider px-4 py-3">
        <span class="text-[14px] text-ink-900">{{ t('Tuesday 15', 'Martes 15') }}</span>
        <span class="text-[12.5px] text-ink-muted">{{ t('Your calendar', 'Tu agenda') }}</span>
      </div>
      <ul class="flex flex-col gap-2 px-4 py-3" data-cy="onboarding-type-preview-visits">
        <li v-for="v in visits" :key="v.time" class="flex items-center gap-3">
          <span class="w-10 shrink-0 text-[12.5px] text-ink-muted">{{ v.time }}</span>
          <span class="flex min-w-0 flex-1 items-center gap-2.5 rounded-ctlSm border border-line px-3 py-2">
            <span aria-hidden="true" class="h-[26px] w-[3px] shrink-0 rounded-full bg-ink-900" />
            <span class="min-w-0">
              <span class="block truncate text-[14px] text-ink-900">{{ v.visit }}</span>
              <span class="block truncate text-[12.5px] text-ink-muted">{{ v.who }}</span>
            </span>
          </span>
        </li>
      </ul>
    </OnboardingPreviewFragment>

    <OnboardingPreviewFragment>
      <ul class="grid grid-cols-1 divide-y divide-line-divider sm:grid-cols-2 sm:divide-y-0" data-cy="onboarding-type-preview-modules">
        <li
          v-for="m in modules"
          :key="m.key"
          class="flex items-center gap-3 border-line-divider px-4 py-3 text-[13.5px] text-ink-900 sm:border-b sm:odd:border-r"
        >
          <span class="min-w-0 flex-1 truncate">{{ t(m.label.en, m.label.es) }}</span>
          <span v-if="m.note === 'extra'" class="shrink-0 text-[12px] text-ink-muted">{{ t('add-on', 'extra') }}</span>
          <span v-else-if="m.note === 'soon'" class="shrink-0 text-[12px] text-ink-muted">{{ t('coming soon', 'próximamente') }}</span>
        </li>
      </ul>
    </OnboardingPreviewFragment>
  </OnboardingPreview>
</template>
