<script setup lang="ts">
import { DELAY_UNITS, say, splitMinutes } from '~/utils/automationCatalog'

// An amount and a unit, stored as minutes -- the one unit the engine's clock
// thinks in, so "2 hours" and "120 minutes" are never two different things.

const props = defineProps<{ modelValue: number; label: string; suffix?: string; testId?: string }>()
const emit = defineEmits<{ 'update:modelValue': [minutes: number] }>()
const t = useT()

type Unit = (typeof DELAY_UNITS)[number]['value']
const unit = ref<Unit>(splitMinutes(props.modelValue).unit)
const amount = computed(() => {
  const per = DELAY_UNITS.find((u) => u.value === unit.value)!.minutes
  return Math.max(0, Math.round((Number(props.modelValue) || 0) / per))
})
watch(
  () => props.modelValue,
  (m) => {
    // An outside change (undo) re-picks the unit that divides it cleanly.
    const per = DELAY_UNITS.find((u) => u.value === unit.value)!.minutes
    if (m % per !== 0) unit.value = splitMinutes(m).unit
  },
)
// Only a whole number of at least 1 is kept. The box shows what is being typed
// until it is left (DraftInput), so an emptied one goes back to what was saved.
function onInput(raw: string) {
  const n = Number(raw)
  if (raw.trim() !== '' && Number.isFinite(n) && n >= 1) update(n)
}
function update(value: number, nextUnit = unit.value) {
  unit.value = nextUnit
  const per = DELAY_UNITS.find((u) => u.value === nextUnit)!.minutes
  emit('update:modelValue', Math.max(1, Math.round(value || 1)) * per)
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2" :data-test="testId">
    <AutomationsDraftInput type="number" min="1" class="w-[90px]" :model-value="amount" :aria-label="label" @update:model-value="onInput($event)" />
    <UiSelect class="min-w-0 w-[150px]" :model-value="unit" :aria-label="t('Unit', 'Unidad')" @update:model-value="update(amount, String($event) as Unit)">
      <option v-for="u in DELAY_UNITS" :key="u.value" :value="u.value">{{ say(t, u.label) }}{{ suffix ? ` ${suffix}` : '' }}</option>
    </UiSelect>
  </div>
</template>
