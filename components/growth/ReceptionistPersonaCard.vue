<script setup lang="ts">
import type { ReceptionistConfig } from '~/composables/useGrowthReceptionist'
import { RECEPTIONIST_LANGUAGES } from '~/utils/receptionistLanguages'

// "Idiomas y tono", the last section of the sheet (ReceptionistKnowledgeSheet):
// its name, its tone, the languages it may answer in, and what it never says.
// These are columns of their own, not part of the sheet, so each saves as it
// changes, as it always did -- there is no Save button for them.
const props = defineProps<{
  config: ReceptionistConfig
  saving: boolean
  save: (patch: Partial<ReceptionistConfig>) => Promise<boolean>
}>()

const t = useT()

const TONES = computed(() => [
  { value: 'warm_brief', label: t('Warm and brief', 'Cercano y breve') },
  { value: 'clinical', label: t('Clinical', 'Clínico') },
  { value: 'chatty', label: t('Chatty', 'Conversacional') },
  { value: 'formal', label: t('Formal (usted)', 'Formal (usted)') },
])

const languages = computed(() => Object.entries(RECEPTIONIST_LANGUAGES).map(([code, names]) => ({ code, label: t(names.en, names.es) })))

// At least one language stays on, because the sentence the prompt builds
// from them cannot name none.
function toggleLanguage(code: string) {
  const current = props.config.languages
  const next = current.includes(code) ? current.filter((l) => l !== code) : [...current, code]
  if (!next.length) return
  props.save({ languages: next })
}

const label = 'mb-2 block text-[13px] text-ink-muted'
</script>

<template>
  <div class="flex flex-col gap-[22px]">
    <label class="block">
      <span :class="label">{{ t('Name it answers with', 'Nombre con el que responde') }}</span>
      <input
        :value="config.personaName"
        type="text"
        maxlength="40"
        class="h-10 w-full max-w-[320px] rounded-ctl border border-line bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-900 focus:outline-none touch:h-11"
        data-test="persona-name"
        @change="save({ personaName: ($event.target as HTMLInputElement).value })"
      >
    </label>

    <div>
      <span :class="label">{{ t('Tone', 'Tono') }}</span>
      <GrowthReceptionistKnowledgeChoice
        :model-value="config.tone"
        :options="TONES"
        :label="t('Tone', 'Tono')"
        :disabled="saving"
        test="tone"
        @update:model-value="(v) => v && save({ tone: v })"
      />
    </div>

    <div>
      <span :class="label">{{ t('Languages it answers in', 'Idiomas en los que responde') }}</span>
      <div class="inline-flex flex-wrap overflow-hidden rounded-ctl border border-line" data-test="languages">
        <button
          v-for="(lang, i) in languages"
          :key="lang.code"
          type="button"
          class="h-9 px-4 text-[14px] disabled:opacity-50 touch:h-11"
          :class="[
            i > 0 ? 'border-l border-line' : '',
            config.languages.includes(lang.code) ? 'bg-line-divider font-medium text-ink-900' : 'bg-surface text-ink-muted hover:text-ink-900',
          ]"
          :aria-pressed="config.languages.includes(lang.code)"
          :disabled="saving"
          :data-test="`language-${lang.code}`"
          @click="toggleLanguage(lang.code)"
        >{{ lang.label }}</button>
      </div>
      <p class="mt-2 text-[13px] text-ink-muted">
        {{ t('It replies in the language the patient writes in, within these.', 'Responde en el idioma en que escribe el paciente, dentro de estos.') }}
      </p>
    </div>

    <label class="block">
      <span :class="label">{{ t('Never says', 'Nunca dice') }}</span>
      <textarea
        :value="config.neverSays"
        rows="3"
        :placeholder="t('e.g. Never quote a discount. Never say we treat children.', 'p. ej. Nunca ofrece descuentos. Nunca dice que tratamos a niños.')"
        class="w-full resize-y rounded-ctl border border-line bg-surface px-3 py-2.5 text-[14px] leading-[1.5] text-ink-900 placeholder:text-ink-faint focus:border-ink-900 focus:outline-none"
        data-test="never-says"
        @change="save({ neverSays: ($event.target as HTMLTextAreaElement).value })"
      />
    </label>
    <p class="text-[13px] text-ink-muted">{{ t('These save as you change them.', 'Esto se guarda al cambiarlo.') }}</p>
  </div>
</template>
