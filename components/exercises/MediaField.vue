<script setup lang="ts">
import { exerciseMediaKind } from '../../composables/useExerciseMedia'

// The "upload a video or photo" control for an exercise, in Settings >
// Exercise Library and in the record's new-exercise form (so a practitioner
// can film it in the staff app and attach it there). It uploads straight
// away and hands back the storage path; the form it sits in saves the path
// with the exercise, and is the one that removes an upload it then discards
// (see useExerciseMedia.remove).
const props = defineProps<{ accountId: string; modelValue: string | null }>()
/** `uploading`: the form it sits in waits, or it would be saved without the video. */
const emit = defineEmits<{ 'update:modelValue': [string | null]; uploading: [boolean] }>()

const t = useT()
const media = useExerciseMedia()
const uploadProgress = media.uploadProgress
const error = ref('')

let gone = false
onBeforeUnmount(() => {
  gone = true
  emit('uploading', false)
})
async function onFile(file: File) {
  error.value = ''
  emit('uploading', true)
  const result = await media.upload(props.accountId, file)
  if (gone) {
    // The form was closed, or moved to another language, meanwhile.
    if ('path' in result) media.remove(result.path)
    return
  }
  emit('uploading', false)
  if ('error' in result) {
    error.value = result.error
    return
  }
  emit('update:modelValue', result.path)
}

// "View" plays it under the field (ExercisesMediaPlayer) rather than in a
// new tab, where an iPhone .mov was a blank page and a download.
const previewing = ref(false)
watch(
  () => props.modelValue,
  () => (previewing.value = false),
)
</script>

<template>
  <div class="text-[12.5px]" data-cy="exercise-media-field">
    <div v-if="modelValue" class="flex flex-wrap items-center gap-3 rounded-ctl border border-line-control bg-surface px-3 py-2">
      <span class="font-normal text-ink-900" data-cy="exercise-media-attached">{{ exerciseMediaKind(modelValue) === 'video' ? t('Video attached', 'Vídeo adjunto') : t('Photo attached', 'Foto adjunta') }}</span>
      <button type="button" class="font-normal text-brand-text" :aria-expanded="previewing" data-cy="exercise-media-view" @click="previewing = !previewing">{{ previewing ? t('Hide', 'Ocultar') : t('View', 'Ver') }}</button>
      <button type="button" class="font-normal text-ink-muted hover:text-danger-text" data-cy="exercise-media-remove" @click="emit('update:modelValue', null)">{{ t('Remove', 'Quitar') }}</button>
    </div>
    <ExercisesMediaPlayer v-if="modelValue && previewing" class="mt-2" :source="{ kind: exerciseMediaKind(modelValue), path: modelValue }" :label="exerciseMediaKind(modelValue) === 'video' ? t('Video attached', 'Vídeo adjunto') : t('Photo attached', 'Foto adjunta')" autoplay />
    <template v-else>
      <UiUploadBtn :progress="uploadProgress" :label="t('+ Upload a video or photo', '+ Subir un vídeo o una foto')" accept="video/*,image/*" input-cy="exercise-media-input" data-cy="exercise-media-upload" @files="(files) => onFile(files[0])" />
      <span class="ml-2 text-ink-faint">{{ t('up to 50 MB', 'hasta 50 MB') }}</span>
    </template>
    <p v-if="error" role="alert" class="mt-1 text-danger-text">{{ error }}</p>
  </div>
</template>
