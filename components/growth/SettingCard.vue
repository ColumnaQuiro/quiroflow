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
      <button
        v-if="action"
        type="button"
        class="shrink-0 text-[12.5px] font-normal text-ink-muted underline decoration-line-control underline-offset-[3px] hover:text-ink-900"
        @click="$emit('action')"
      >{{ action }}</button>
    </div>
    <slot />
  </section>
</template>
