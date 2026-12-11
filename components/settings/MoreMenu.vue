<script setup lang="ts">
// The ⋯ beside a detail page's name (a location, a person, a role): the
// actions that are decisions on their own -- archive, delete, deactivate --
// out of the page's flow and one click away. Items are the default slot;
// each is a <SettingsMoreMenuItem>, and choosing one closes the menu.
const props = defineProps<{ label: string; cy?: string }>()
const open = ref(false)
const root = ref<HTMLElement | null>(null)

function onDocClick(e: MouseEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false
}
onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKey)
})
onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKey)
})
provide('settingsMoreMenuClose', () => (open.value = false))
defineExpose({ close: () => (open.value = false) })
</script>

<template>
  <div ref="root" class="relative">
    <button
      type="button"
      :data-cy="props.cy"
      :aria-label="label"
      :title="label"
      :aria-expanded="open"
      aria-haspopup="menu"
      class="flex h-[34px] w-[34px] items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11"
      :class="open ? 'bg-surface-subtle text-ink-900' : ''"
      @click="open = !open"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="12.5" cy="8" r="1.3" /></svg>
    </button>
    <div v-if="open" role="menu" class="absolute right-0 top-10 z-20 flex w-[300px] flex-col rounded-card border border-line bg-surface p-1.5 shadow-popover">
      <slot />
    </div>
  </div>
</template>
