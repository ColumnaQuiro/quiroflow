<script setup lang="ts">
import { handOffSkeleton } from '../../utils/skeletonHandoff'

// A grey block where something is loading. It fades over what replaces it
// (utils/skeletonHandoff.ts) instead of vanishing.
const el = ref<HTMLElement | null>(null)
let path = ''
onMounted(() => (path = location.pathname))
onBeforeUnmount(() => handOffSkeleton(el.value, path))
</script>

<template>
  <div ref="el" class="skeleton-shimmer" aria-hidden="true" />
</template>
