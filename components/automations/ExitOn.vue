<script setup lang="ts">
import { EXIT_EVENTS, say } from '~/utils/automationCatalog'

// "Leave before the end": the person leaves the automation as soon as any of
// these happens, whatever step they are on (`exit_on`). Step 2 of the builder
// and Settings show the same rows.

const b = useBuilder()
const t = useT()
const rule = computed(() => b.draft.value.rule)
const exits = computed(() => EXIT_EVENTS.filter((e) => !e.leadOnly || b.isLead.value))
function toggleExit(value: string, on: boolean) {
  const next = new Set(rule.value.exit_on)
  if (on) next.add(value)
  else next.delete(value)
  b.updateRule({ exit_on: [...next] })
}
</script>

<template>
  <div class="flex flex-col">
    <SettingsSwitchRow
      v-for="(e, i) in exits"
      :key="e.value"
      :model-value="rule.exit_on.includes(e.value)"
      :divided="i > 0"
      :title="say(t, e.label)"
      :description="say(t, e.hint)"
      :data-test="`exit-${e.value}`"
      @update:model-value="toggleExit(e.value, $event)"
    />
  </div>
</template>
