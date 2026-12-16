<script setup lang="ts">
// One action in a <UiMenu>, with an optional note under it in grey: why it
// cannot be done right now, or what doing it means. Choosing it closes the
// menu.
import { UI_MENU_CLOSE } from './Menu.vue'

defineProps<{ danger?: boolean; disabled?: boolean; note?: string; noteCy?: string }>()
const emit = defineEmits<{ select: [] }>()
const close = inject(UI_MENU_CLOSE, () => {})
function choose() {
  close()
  emit('select')
}
</script>

<template>
  <button
    type="button"
    role="menuitem"
    :disabled="disabled"
    class="flex flex-col gap-0.5 rounded-ctl px-3 py-2.5 text-left text-[14.5px] outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle disabled:cursor-not-allowed disabled:text-ink-faint"
    :class="danger ? 'text-danger-text' : 'text-ink-900'"
    @click="choose"
  >
    <slot />
    <span v-if="note" class="text-[13px] leading-snug text-ink-500" :data-cy="noteCy">{{ note }}</span>
  </button>
</template>
