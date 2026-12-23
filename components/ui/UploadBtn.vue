<script setup lang="ts">
// A button that opens the file picker and, while the files go up, becomes the
// bar that says how far they are. `progress` is 0 to 100, or null when nothing
// is uploading. The button is the input's label, and the input is sr-only
// rather than hidden, so the keyboard reaches it.
defineProps<{ progress: number | null; label: string; accept?: string; multiple?: boolean; inputCy?: string }>()
const emit = defineEmits<{ files: [File[]] }>()
const t = useT()

function onChange(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  // Emptied now, so the same file can be chosen again after a failure.
  input.value = ''
  if (files.length) emit('files', files)
}
</script>

<template>
  <label
    class="relative inline-flex h-8 min-w-[140px] shrink-0 items-center justify-center whitespace-nowrap px-2.5 text-[12.5px] font-normal text-ink-500 touch:h-10"
    :class="progress === null ? 'group cursor-pointer' : 'cursor-progress'"
  >
    <!-- The button's own box, which flattens into the track of the bar. -->
    <span
      class="absolute left-0 overflow-hidden border transition-all duration-200 ease-out"
      :class="progress === null
        ? 'right-0 top-0 h-full rounded-ctl border-line-control bg-surface group-focus-within:shadow-focus group-hover:border-line-controlHover'
        : 'right-11 top-[calc(50%-2px)] h-1 rounded-[2px] border-transparent bg-chip-bg'"
      aria-hidden="true"
    >
      <span class="absolute inset-y-0 left-0 bg-ink-900 transition-[width,opacity] duration-200 ease-out" :class="progress === null ? 'opacity-0' : 'opacity-100'" :style="{ width: `${progress ?? 0}%` }" />
    </span>
    <span class="relative transition-opacity duration-150" :class="progress === null ? '' : 'opacity-0'">{{ label }}</span>
    <span v-if="progress !== null" role="progressbar" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="progress" :aria-label="t('Uploading…', 'Subiendo…')" class="absolute right-0 tabular-nums text-ink-700" data-cy="upload-progress">{{ progress }}%</span>
    <input type="file" class="sr-only" :accept="accept" :multiple="multiple" :disabled="progress !== null" :data-cy="inputCy" @change="onChange" />
  </label>
</template>
