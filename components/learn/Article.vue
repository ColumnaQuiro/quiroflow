<script setup lang="ts">
import { videoEmbedUrl } from '../../utils/learn'
import { learnContentFromBody, learnLegacyVideo, normalizeLearnContent, type LearnBlock } from '../../utils/learnContent'

// One education article as a patient reads it -- in the app, the portal and
// the no-login link (pages/aprende), and the editor's preview. The body is
// blocks (utils/learnContent.ts, drawn by LearnBlocks, never as HTML); an
// article written before blocks existed has only its plain-text body, read
// as paragraphs. A video is framed only when it is YouTube or Vimeo
// (utils/learn.ts), anything else is a plain link. The clinic's own
// uploaded video comes as `mediaSrc` (and its path as `mediaPath`), its
// cover as `coverSrc` and the images and videos in its text as `images`
// (path → URL), all signed.
//
// The cover is a photo or a video (canvas «Ajustes 8»). The video columns
// also carry a copy of the first video in the text for older app versions
// (learnLegacyVideo): a copy is not drawn twice, and what is left is the
// cover video, or -- beside a cover photo, from before -- a video under it.
const props = defineProps<{
  title: string
  summary?: string | null
  body?: string | null
  content?: LearnBlock[] | null
  images?: Record<string, string>
  coverSrc?: string | null
  mediaSrc?: string | null
  mediaPath?: string | null
  videoUrl?: string | null
  minutes?: number | null
  clinicName?: string | null
}>()

const blocks = computed(() => {
  const content = normalizeLearnContent(props.content ?? [])
  return content.length ? content : learnContentFromBody(props.body)
})
const legacy = computed(() => learnLegacyVideo(blocks.value, { url: props.videoUrl, path: props.mediaPath }))
const media = computed(() => (props.mediaPath ? (legacy.value.path ? props.mediaSrc : null) : props.mediaSrc) ?? null)
const link = computed(() => legacy.value.url)
const embed = computed(() => videoEmbedUrl(link.value))
const hasVideo = computed(() => !!(media.value || link.value || (props.mediaPath && legacy.value.path)))
const videoIsCover = computed(() => !props.coverSrc && hasVideo.value)
</script>

<template>
  <article class="flex flex-col gap-4" data-cy="learn-article">
    <img v-if="coverSrc" v-reveal :src="coverSrc" alt="" class="aspect-[16/9] w-full rounded-card bg-surface-subtle object-cover" data-cy="learn-cover" />
    <div v-if="videoIsCover" class="flex flex-col gap-3" data-cy="learn-cover-video">
      <video v-if="media" :src="media" controls playsinline preload="metadata" class="max-h-[70vh] w-full rounded-card bg-black object-contain" data-cy="learn-media" />
      <div v-else-if="mediaPath && legacy.path" class="aspect-video w-full animate-pulse rounded-card bg-surface-subtle" aria-hidden="true" />
      <div v-if="embed" class="relative w-full overflow-hidden rounded-card bg-ink-900" style="padding-top: 56.25%">
        <iframe :src="embed" :title="title" class="absolute inset-0 h-full w-full" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin" data-cy="learn-video" />
      </div>
      <a v-else-if="link" :href="link" target="_blank" rel="noopener noreferrer" class="text-[15px] font-normal text-brand-text underline">Ver el vídeo</a>
    </div>
    <div class="flex flex-col gap-1">
      <p v-if="clinicName || minutes" class="text-[12.5px] text-ink-muted">
        {{ [clinicName, minutes ? `${minutes} min` : null].filter(Boolean).join(' · ') }}
      </p>
      <h1 class="text-[22px] font-semibold leading-tight text-ink-900">{{ title }}</h1>
      <p v-if="summary" class="text-[15px] text-ink-500">{{ summary }}</p>
    </div>
    <template v-if="!videoIsCover">
      <video v-if="media" :src="media" controls playsinline preload="metadata" class="max-h-[70vh] w-full rounded-card bg-black object-contain" data-cy="learn-media" />
      <div v-if="embed" class="relative w-full overflow-hidden rounded-card bg-ink-900" style="padding-top: 56.25%">
        <iframe :src="embed" :title="title" class="absolute inset-0 h-full w-full" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin" data-cy="learn-video" />
      </div>
      <a v-else-if="link" :href="link" target="_blank" rel="noopener noreferrer" class="text-[15px] font-normal text-brand-text underline">Ver el vídeo</a>
    </template>
    <LearnBlocks v-if="blocks.length" :blocks="blocks" :images="images" />
    <slot />
  </article>
</template>
