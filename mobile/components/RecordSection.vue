<script setup lang="ts">
// One block of the patient's record on the app: its name in grey, one thing
// to do beside it in ink, and what it holds, on white inside a hairline.
defineProps<{ title: string; action?: string; actionCy?: string }>()
const emit = defineEmits<{ action: [] }>()
</script>

<template>
  <section class="rounded-card border border-line bg-surface px-3.5 py-3">
    <div class="flex min-h-6 items-center justify-between gap-2">
      <h2 class="min-w-0 text-[13px] font-normal text-ink-muted">{{ title }}</h2>
      <button v-if="action" type="button" class="-my-2.5 -mr-1 flex h-11 shrink-0 items-center px-1 text-[13px] font-normal text-ink-900 underline decoration-line-control underline-offset-4" :data-cy="actionCy" @click="emit('action')">{{ action }}</button>
    </div>
    <slot />
  </section>
</template>
