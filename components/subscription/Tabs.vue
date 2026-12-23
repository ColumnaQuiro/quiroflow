<script setup lang="ts">
// Plan · Add-ons · Payments and invoices: underlined tabs, as on every
// «lujo y simplicidad» page, and real tabs underneath -- one tab stop, the
// arrows move between them.
const props = defineProps<{ items: { key: string; label: string }[]; modelValue: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const t = useT()

const root = ref<HTMLElement | null>(null)

function onKeydown(event: KeyboardEvent) {
  const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End']
  if (!keys.includes(event.key)) return
  event.preventDefault()
  const index = props.items.findIndex((i) => i.key === props.modelValue)
  const last = props.items.length - 1
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? last : event.key === 'ArrowRight' ? Math.min(last, index + 1) : Math.max(0, index - 1)
  const item = props.items[next]
  if (!item) return
  emit('update:modelValue', item.key)
  nextTick(() => root.value?.querySelector<HTMLElement>(`[data-key="${item.key}"]`)?.focus())
}
</script>

<template>
  <div ref="root" v-glide role="tablist" :aria-label="t('Subscription', 'Suscripción')" class="flex gap-7 overflow-x-auto border-b border-line-row" @keydown="onKeydown">
    <button
      v-for="item in items"
      :key="item.key"
      :data-key="item.key"
      :data-cy="`subscription-tab-${item.key}`"
      type="button"
      role="tab"
      :aria-selected="item.key === modelValue"
      :tabindex="item.key === modelValue ? 0 : -1"
      class="relative -mb-px shrink-0 whitespace-nowrap border-b-2 pb-3 pt-2.5 text-[15px] outline-none focus-visible:text-ink-900 touch:pb-3.5"
      :class="item.key === modelValue ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
      @click="emit('update:modelValue', item.key)"
    >
      {{ item.label }}
    </button>
  </div>
</template>
