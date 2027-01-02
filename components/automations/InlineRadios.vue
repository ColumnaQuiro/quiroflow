<script setup lang="ts">
import { SECTION } from '~/utils/automationUi'

// Two or three short answers side by side: "Añadir / Quitar".

const props = defineProps<{ modelValue: string; label: string; options: { value: string; label: string; test?: string }[]; untitled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const name = useId()
</script>

<template>
  <div class="flex flex-col gap-2.5" role="radiogroup" :aria-label="props.label">
    <span v-if="!untitled" :class="SECTION">{{ props.label }}</span>
    <div class="flex flex-wrap gap-x-7 gap-y-2">
      <label v-for="o in options" :key="o.value" class="flex cursor-pointer items-center gap-2.5 text-[14.5px] leading-snug text-ink-900 touch:min-h-11">
        <input type="radio" :name="name" class="h-4 w-4 shrink-0 cursor-pointer accent-ink-900" :checked="modelValue === o.value" :data-test="o.test" @change="emit('update:modelValue', o.value)" />
        {{ o.label }}
      </label>
    </div>
  </div>
</template>
