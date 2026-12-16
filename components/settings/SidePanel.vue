<script setup lang="ts">
// A panel that slides in from the right over a settings page (canvas 3:
// one message's settings, «Configurar a mano»). What is in it saves as it
// changes, like the page under it, so it has a close button and nothing
// else to confirm. The panel itself is UiSheet; this only spaces the
// sections the settings pages put in it.
const props = defineProps<{ title: string; cy?: string }>()
const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <UiSheet :title="props.title" :cy="props.cy" @close="emit('close')">
    <template v-if="$slots.actions" #actions><slot name="actions" /></template>
    <div class="flex flex-col gap-7">
      <slot />
    </div>
  </UiSheet>
</template>
