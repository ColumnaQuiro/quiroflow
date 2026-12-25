<script setup lang="ts">
// The receptionist config is a dozen small panels that differ only in what
// they hold, so they share one frame. A heading and its content on white --
// no box, no shadow (canvas MxDXfys64T6RGM8rmFAVMe) -- spaced apart by the
// page rather than drawn apart.
defineProps<{ title: string; action?: string }>()
defineEmits<{ action: [] }>()
</script>

<template>
  <section class="flex flex-col gap-3">
    <div class="flex items-baseline justify-between gap-3">
      <h2 class="text-[13px] font-semibold text-ink-900">{{ title }}</h2>
      <UiBtn v-if="action" variant="link" tone="ink" size="sm" class="shrink-0" @click="$emit('action')">{{ action }}</UiBtn>
    </div>
    <slot />
  </section>
</template>
