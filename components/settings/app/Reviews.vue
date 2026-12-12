<script setup lang="ts">
// Settings › App de pacientes › Reseñas: the app asks for stars after the Nth
// completed visit, once (mobile/components/PatientReviewPrompt.vue). At the
// chosen number of stars it opens the clinic's review page; below it, what the
// patient writes reaches the clinic as a message and goes no further.
//
// The review page is google_review_url, the link Settings › Reseñas already
// holds for the review messages; it is shown here and changed there. Without
// one, the app does not ask.
const props = defineProps<{ account: Record<string, unknown>; save: (update: Record<string, unknown>) => Promise<boolean> }>()
const t = useT()
const { row, labelCol, h1, inputClass } = useSettingsAppStyles()

const enabled = computed(() => props.account.patient_app_review_enabled === true)
const afterVisit = computed(() => Number(props.account.patient_app_review_after_visit ?? 3))
const minStars = computed(() => Number(props.account.patient_app_review_min_stars ?? 5))
const reviewUrl = computed(() => String(props.account.google_review_url ?? '').trim())
const shownUrl = computed(() => reviewUrl.value.replace(/^https?:\/\/(www\.)?/, ''))
const VISITS = [1, 2, 3, 4, 5, 6, 8, 10]
const visitOptions = computed(() => [...new Set([...VISITS, afterVisit.value])].sort((a, b) => a - b))
</script>

<template>
  <div class="flex max-w-[820px] flex-col gap-6" data-cy="app-reviews">
    <h2 :class="h1">
      {{ t('Reviews', 'Reseñas') }}
      <SettingsInfoTip :text="t('After a visit, the app asks how it went with stars. With a good score it takes them to your review page; with less, their comment reaches you and stays inside the clinic.', 'Tras una visita, la app pregunta qué tal con estrellas. Con buena nota le lleva a tu página de reseñas; con menos, su comentario te llega a ti y no sale de la clínica.')" />
    </h2>

    <section>
      <div :class="row">
        <div :class="labelCol">{{ t('Ask for a review in the app', 'Pedir una reseña en la app') }}</div>
        <SettingsToggle
          tone="ink"
          :model-value="enabled"
          :disabled="!reviewUrl && !enabled"
          :aria-label="t('Ask for a review in the app', 'Pedir una reseña en la app')"
          data-cy="app-review-enabled"
          @update:model-value="save({ patient_app_review_enabled: $event })"
        />
      </div>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1"><label for="app-review-after">{{ t('From visit', 'A partir de la visita') }}</label> <SettingsInfoTip :text="t('Asked once per patient. If they close it without answering, it asks again at the next visit, three times at most.', 'Se pregunta una sola vez por paciente. Si cierra sin contestar, se vuelve a preguntar a la siguiente visita, como mucho tres veces.')" /></span></div>
        <select
          id="app-review-after"
          :value="String(afterVisit)"
          :class="[inputClass, 'w-[180px]']"
          data-cy="app-review-after"
          @change="save({ patient_app_review_after_visit: Number(($event.target as HTMLSelectElement).value) })"
        >
          <option v-for="n in visitOptions" :key="n" :value="String(n)">{{ t(`Visit ${n}`, `${n}.ª visita`) }}</option>
        </select>
      </div>
      <div :class="row">
        <div :class="labelCol"><label for="app-review-stars">{{ t('We take them to your review page if they give', 'Le llevamos a tu página de reseñas si da') }}</label></div>
        <select
          id="app-review-stars"
          :value="String(minStars)"
          :class="[inputClass, 'w-[180px]']"
          data-cy="app-review-stars"
          @change="save({ patient_app_review_min_stars: Number(($event.target as HTMLSelectElement).value) })"
        >
          <option value="5">{{ t('5 stars', '5 estrellas') }}</option>
          <option value="4">{{ t('4 or 5 stars', '4 o 5 estrellas') }}</option>
        </select>
      </div>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Your review page', 'Tu página de reseñas') }} <SettingsInfoTip :text="t('The same link as Settings › Reviews, the one the review messages use.', 'Es el mismo enlace de Ajustes › Reseñas, el que usan los mensajes de reseña.')" /></span></div>
        <span v-if="reviewUrl" class="min-w-0 max-w-[340px] truncate text-[13.5px] text-ink-500" data-cy="app-review-url">{{ shownUrl }}</span>
        <span v-else class="text-[13.5px] text-ink-500" data-cy="app-review-url-missing">{{ t('Not set yet: the app does not ask without it.', 'Aún no está: sin ella la app no pregunta.') }}</span>
        <NuxtLink to="/settings/reviews" class="text-[14px] text-ink-900 underline-offset-[3px] hover:underline" data-cy="app-review-url-change">{{ reviewUrl ? t('Change', 'Cambiar') : t('Add', 'Añadir') }}</NuxtLink>
      </div>
    </section>
  </div>
</template>
