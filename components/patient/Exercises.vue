<script setup lang="ts">
import { exerciseDoseLabel, exerciseProgressiveHint } from '../../utils/exerciseDose'
import { exerciseMediaSource } from '../../composables/useExerciseMedia'
import { thisWeek } from '../../utils/careStreak'
import { deviceDay } from '../../utils/exerciseWeek'
import { videoEmbedUrl } from '../../utils/learn'

// "Ejercicios", in the app and the portal: how this week has gone, and what
// the clinic gave this patient to do at home, each with a circle to tick
// today off (the practitioner sees the ticks on the record). Tapping one
// opens how to do it: its video or photo -- uploaded by the clinic, from
// QuiroFlow's catalogue or a YouTube/Vimeo link, all played right here --
// the clinic's note, the steps and its own week. A link to any other site
// opens outside. A progressive one says how to build up instead of numbers.
const props = defineProps<{ patientId: string }>()

const t = useT()
const { items, loading, loadError, busyId, error, load, doneToday, toggleToday } = usePatientExercises(() => props.patientId)
const dose = (pe: Parameters<typeof exerciseDoseLabel>[0]) => exerciseDoseLabel(pe, t)

const today = computed(() => deviceDay(new Date()))
const daysOf = (list: typeof items.value) => new Set(list.flatMap((pe) => pe.patient_exercise_logs.map((l) => l.done_on)))
const weekDone = computed(() => daysOf(items.value))
const weekCount = computed(() => thisWeek(today.value).filter((d) => weekDone.value.has(d)).length)
const doneCount = computed(() => items.value.filter((pe) => doneToday(pe)).length)

const openId = ref<string | null>(null)
const shown = computed(() => items.value.find((pe) => pe.id === openId.value) ?? null)
const source = computed(() => (shown.value?.exercises ? exerciseMediaSource(shown.value.exercises) : null))
/** Their link, when it is not what is playing above. */
const otherLink = computed(() => {
  const ex = shown.value?.exercises
  return ex?.media_url && source.value?.kind !== 'embed' ? ex.media_url : null
})
const openLink = (url: string) => openWhenReady(async () => url)

// "Actualizado el 22 dic.": for two weeks after the clinic changed the note
// or the dose, so the patient who got the push sees which one, and what.
const { preference } = useLang()
const UPDATED_SHOWN_MS = 14 * 24 * 60 * 60 * 1000
function updatedOn(pe: { instructions_updated_at?: string | null }): string {
  const at = pe.instructions_updated_at
  if (!at || Date.now() - new Date(at).getTime() > UPDATED_SHOWN_MS) return ''
  return new Date(at).toLocaleDateString(uiLocaleTag(preference.value), { day: 'numeric', month: 'short' })
}
</script>

<template>
  <div data-cy="patient-exercises">
    <div v-if="loading" class="space-y-3"><UiSkeleton class="h-9 w-full rounded-ctl" /><UiSkeleton v-for="i in 3" :key="i" class="h-[62px] w-full rounded-ctl" /></div>
    <PatientLoadError v-else-if="loadError" @retry="load" />
    <PatientEmpty v-else-if="!items.length" :text="t('Your clinic has not given you any exercises yet.', 'Tu clínica aún no te ha dado ejercicios.')" />
    <template v-else>
      <div class="flex justify-between pb-2 text-[13.5px] text-ink-muted">
        <span>{{ t('This week', 'Esta semana') }}</span>
        <span data-cy="exercises-week-count">{{ t(`${weekCount} of 7 days`, `${weekCount} de 7 días`) }}</span>
      </div>
      <PatientWeekDots :done="weekDone" :today="today" />

      <p class="pt-7 text-[13.5px] text-ink-muted" data-cy="exercises-today-count">{{ t('Today', 'Hoy') }} · {{ t(`${doneCount} of ${items.length}`, `${doneCount} de ${items.length}`) }}</p>
      <ul>
        <li v-for="pe in items" :key="pe.id" class="flex items-center gap-3 border-b border-line-row" data-cy="patient-exercise">
          <button type="button" class="flex min-w-0 flex-1 items-center gap-3.5 rounded-ctl py-3 text-left outline-none focus-visible:shadow-focus" aria-haspopup="dialog" data-cy="exercise-open" @click="openId = pe.id">
            <ExercisesThumb :exercise="pe.exercises" class="h-[50px] w-[88px] sm:h-[63px] sm:w-28" />
            <span class="min-w-0 flex-1">
              <span class="block text-[15px] leading-snug text-ink-900">{{ pe.exercises?.name }}</span>
              <span v-if="dose(pe)" class="block text-[13.5px] text-ink-muted" data-cy="exercise-dose">{{ dose(pe) }}</span>
              <span v-if="updatedOn(pe)" class="block text-[12.5px] text-ink-muted" data-cy="exercise-updated">{{ t(`Updated ${updatedOn(pe)}`, `Actualizado el ${updatedOn(pe)}`) }}</span>
            </span>
          </button>
          <button
            type="button"
            class="qf-hit flex h-9 w-9 shrink-0 items-center justify-center rounded-full border outline-none transition-colors focus-visible:shadow-focus"
            :class="doneToday(pe) ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line-control bg-surface'"
            :disabled="busyId === pe.id"
            :aria-pressed="doneToday(pe)"
            :aria-label="t(`${pe.exercises?.name ?? ''}: done today`, `${pe.exercises?.name ?? ''}: hecho hoy`)"
            data-cy="exercise-done-today"
            @click="toggleToday(pe)"
          >
            <svg v-if="doneToday(pe)" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
          </button>
        </li>
      </ul>
      <p v-if="error && !shown" role="alert" class="pt-3 text-[13.5px] text-danger-text">{{ error }}</p>
    </template>

    <UiModal v-if="shown" size="md" :title="shown.exercises?.name ?? ''" cy="exercise-sheet" @close="openId = null">
      <ExercisesCatalogVideo v-if="source?.kind === 'catalog'" :slug="source.slug" :label="shown.exercises?.name" data-cy="exercise-player" />
      <ExercisesMediaPlayer v-else-if="source" :key="shown.id" :source="source" :label="shown.exercises?.name ?? ''" data-cy="exercise-player" />
      <p v-if="dose(shown)" class="pt-3 text-[14px] text-ink-muted" data-cy="exercise-sheet-dose">{{ dose(shown) }}</p>
      <p v-if="shown.progressive" class="pt-2 text-[14.5px] leading-relaxed text-ink-800" data-cy="exercise-progressive-hint">{{ exerciseProgressiveHint(t) }}</p>
      <p v-if="shown.notes" class="pt-3 text-[14.5px] leading-relaxed text-ink-900">«<span class="whitespace-pre-line" data-cy="exercise-note">{{ shown.notes }}</span>» <span class="text-ink-muted">— {{ t('your clinic', 'tu clínica') }}</span></p>
      <template v-if="shown.exercises?.instructions">
        <h3 class="pt-5 text-[13.5px] font-normal text-ink-muted">{{ t('How to do it', 'Cómo hacerlo') }}</h3>
        <p class="whitespace-pre-line pt-1 text-[14.5px] leading-relaxed text-ink-900">{{ shown.exercises.instructions }}</p>
      </template>
      <UiBtn v-if="otherLink" variant="link" tone="ink" class="mt-3" data-cy="exercise-media" @click="openLink(otherLink)">{{ source || !videoEmbedUrl(otherLink) ? t('Open the link', 'Abrir el enlace') : t('Watch the video', 'Ver el vídeo') }}</UiBtn>
      <h3 class="pb-2 pt-5 text-[13.5px] font-normal text-ink-muted">{{ t('This week', 'Esta semana') }}</h3>
      <PatientWeekDots :done="daysOf([shown])" :today="today" />
      <template #footer>
        <p v-if="error" role="alert" class="w-full text-[13.5px] text-danger-text">{{ error }}</p>
        <UiBtn :variant="doneToday(shown) ? 'secondary' : 'primary'" size="lg" class="w-full" :disabled="busyId === shown.id" :aria-pressed="doneToday(shown)" data-cy="exercise-sheet-done" @click="toggleToday(shown)">{{ doneToday(shown) ? t('✓ Done today', '✓ Hecho hoy') : t('Done today', 'Hecho hoy') }}</UiBtn>
      </template>
    </UiModal>
  </div>
</template>
