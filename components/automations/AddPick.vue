<script setup lang="ts">
// «+ Añadir condición»: a native select that reads as a line of text, so
// what can be added opens under it grouped, with the keyboard and on a phone
// too. It goes back to its first line once something is chosen.

export interface AddPickGroup {
  label: string
  options: { value: string; label: string; hint?: string }[]
}
defineProps<{ text: string; label: string; groups: AddPickGroup[] }>()
const emit = defineEmits<{ pick: [value: string] }>()
function onChange(el: HTMLSelectElement) {
  const value = el.value
  el.value = ''
  if (value) emit('pick', value)
}
</script>

<template>
  <!-- ui-primitives-ok: a select drawn as a line of text, reset by hand -->
  <select
    class="h-9 max-w-full cursor-pointer appearance-none self-start rounded-ctlSm border-0 bg-transparent p-0 text-[14.5px] text-ink-900 [field-sizing:content] hover:text-ink-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink-900 touch:h-11"
    value=""
    :aria-label="label"
    @change="onChange($event.target as HTMLSelectElement)"
  >
    <option value="" disabled>+&nbsp;&nbsp;{{ text }}</option>
    <optgroup v-for="g in groups" :key="g.label" :label="g.label">
      <option v-for="o in g.options" :key="o.value" :value="o.value" :title="o.hint">{{ o.label }}</option>
    </optgroup>
  </select>
</template>
