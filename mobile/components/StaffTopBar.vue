<script setup lang="ts">
// The first line of a tab's own screen: its name, small, and the three things
// that are always in the same corner. The screen's own tools go under it.
// Its height and its insets are set here and nowhere else, so the corner does
// not move by a pixel from one tab to the next: a screen gives it the full
// width and adds no padding or line of its own. The Calendar fills the slot,
// with its date where the others have their name.
defineProps<{ title?: string }>()
</script>

<template>
  <div class="flex min-h-[56px] shrink-0 items-center gap-0.5 pl-5 pr-2 pt-1 short:min-h-[48px] short:pr-[calc(env(safe-area-inset-right)+0.5rem)]" data-cy="staff-top-bar">
    <slot>
      <h1 class="min-w-0 flex-1 truncate text-[18px] font-semibold tracking-[-0.01em] text-ink-900">{{ title }}</h1>
    </slot>
    <StaffTopIcons />
  </div>
</template>
