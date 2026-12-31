<script setup lang="ts">
// "SMS ▾", in the message box: the channel this message goes on, where the
// clinic has more than one (useInboxChannel).
defineProps<{ channel: string; channels: { value: string; label: string; disabled?: boolean }[] }>()
const emit = defineEmits<{ pick: [channel: string] }>()
const t = useT()
</script>

<template>
  <span class="relative inline-flex h-[38px] shrink-0 items-center touch:h-11">
    <!-- ui-primitives-ok: words inside the message box, not a field of its own -->
    <select
      :value="channel"
      :aria-label="t('Channel for this message', 'Canal de este mensaje')"
      class="h-7 cursor-pointer appearance-none rounded-ctl border-0 bg-transparent py-0 pl-1.5 pr-5 text-[13px] text-ink-900 outline-none [field-sizing:content] hover:bg-surface-subtle focus-visible:shadow-focus touch:h-11"
      data-cy="composer-channel"
      @change="emit('pick', ($event.target as HTMLSelectElement).value)"
    >
      <option v-for="c in channels" :key="c.value" :value="c.value" :disabled="c.disabled">{{ c.label }}</option>
    </select>
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" class="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-ink-500"><path d="M2 3.5l3 3 3-3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" /></svg>
  </span>
</template>
