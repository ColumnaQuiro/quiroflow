<script setup lang="ts">
// One sidebar icon: a line drawing on a 24-unit grid (the paths live in
// composables/useSidebarNavItems.ts). Drawn as it is, with no box around it,
// as PracticeHub does (approved 5 Dec 2026, canvas WpY2444XemkX7Rz3JaokXj):
// the row it sits in shows hover (grey) and "you are here" (the brand tint,
// AppSidebar's activeRowClass), and on the page you are on the icon itself
// turns brand and a touch bolder. It used to sit in a solid brand tile there,
// which with the grey row made two marks for one thing. Every icon keeps the
// same 23px box so the labels line up.
defineProps<{ path: string; active?: boolean }>()
</script>

<template>
  <span
    class="flex h-[23px] w-[23px] shrink-0 items-center justify-center"
    :class="active ? 'text-brand' : ''"
    data-cy="sidebar-icon"
    :data-active="active ? 'true' : undefined"
    aria-hidden="true"
  >
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      :stroke-width="active ? 2 : 1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
    ><path :d="path" /></svg>
  </span>
</template>
