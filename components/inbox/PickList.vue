<script setup lang="ts">
// What the message box offers while something is typed in it: the saved
// replies after "/", a colleague after "@". The box keeps the cursor and the
// keys (InboxComposer); this draws the list over it.
export interface InboxPick { id: string; title: string; text?: string }
const props = defineProps<{ id: string; items: InboxPick[]; active: number; label: string; empty?: string; optionCy: string }>()
const emit = defineEmits<{ pick: [item: InboxPick]; hover: [index: number] }>()
const el = ref<HTMLElement>()
watch(() => props.active, (i) => el.value?.querySelectorAll('[role=option]')[i]?.scrollIntoView({ block: 'nearest' }), { flush: 'post' })
</script>

<template>
  <div class="absolute inset-x-0 bottom-[calc(100%+8px)] z-30 rounded-[12px] border border-line bg-surface p-1.5 shadow-popover">
    <p v-if="!items.length" class="px-2.5 py-2 text-[13px] text-ink-muted">{{ empty }}</p>
    <div v-else :id="id" ref="el" role="listbox" :aria-label="label" class="max-h-[min(320px,40dvh)] overflow-y-auto">
      <!-- mousedown, so the box does not lose the cursor. -->
      <div
        v-for="(item, i) in items"
        :id="`${id}-${i}`"
        :key="item.id"
        role="option"
        :aria-selected="i === active"
        class="flex min-h-9 cursor-pointer items-baseline gap-3 rounded-lg px-2.5 py-2 text-[13.5px] text-ink-900 touch:min-h-11"
        :class="i === active && 'bg-chip-bg'"
        :data-cy="optionCy"
        @mousemove="i !== active && emit('hover', i)"
        @mousedown.prevent="emit('pick', item)"
      >
        <span class="max-w-[45%] shrink-0 truncate font-medium">{{ item.title }}</span>
        <span v-if="item.text" class="min-w-0 flex-1 truncate text-ink-muted">{{ item.text }}</span>
      </div>
    </div>
  </div>
</template>
