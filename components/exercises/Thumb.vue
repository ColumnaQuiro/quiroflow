<script setup lang="ts">
// A library exercise's picture in a list: the clinic's own photo or a frame
// of its video, the catalogue's poster, or YouTube's. Grey when there is
// none. The signed addresses of everything on screen are asked for together
// (useExerciseThumbs).
import { exerciseMediaSource } from '../../composables/useExerciseMedia'
import { useExerciseThumbs } from '../../composables/useExerciseThumbs'
import { videoThumbnailUrl } from '../../utils/learn'

const props = defineProps<{ exercise: { media_path?: string | null; starter_key?: string | null; media_url?: string | null } | null | undefined }>()
const catalog = useExerciseCatalog()
const thumbs = useExerciseThumbs()

const source = computed(() => (props.exercise ? exerciseMediaSource(props.exercise) : null))
watch(source, (s) => s && 'path' in s && thumbs.want(s.path), { immediate: true })
const image = computed(() => {
  const s = source.value
  if (!s) return null
  if (s.kind === 'catalog') return catalog.media(s.slug).poster
  if (s.kind === 'embed') return videoThumbnailUrl(s.link)
  return s.kind === 'image' ? thumbs.url(s.path) : null
})
const video = computed(() => (source.value?.kind === 'video' ? thumbs.url(source.value.path) : null))
// A poster that is not there any more leaves the grey box, not a torn icon.
const broken = ref(false)
watch(image, () => (broken.value = false))
</script>

<template>
  <span class="relative block shrink-0 overflow-hidden rounded-[6px] bg-surface-subtle">
    <img v-if="image && !broken" :src="image" alt="" loading="lazy" class="h-full w-full object-cover" @error="broken = true" />
    <!-- #t skips the black first frame, and is what makes iOS draw one at all. -->
    <video v-else-if="video" :src="`${video}#t=0.5`" preload="metadata" muted playsinline tabindex="-1" aria-hidden="true" class="pointer-events-none h-full w-full object-cover" />
    <span v-else class="flex h-full w-full items-center justify-center text-ink-faint" aria-hidden="true">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" class="h-3.5 w-3.5"><path d="M1.5 8h13M4 5v6M12 5v6" /></svg>
    </span>
    <slot />
  </span>
</template>
