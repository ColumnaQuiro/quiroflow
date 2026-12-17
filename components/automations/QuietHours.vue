<script setup lang="ts">
import { DEFAULT_QUIET_HOURS, quietHoursText, weekdayName } from '~/utils/automationCatalog'
import { FIELD } from '~/utils/automationUi'

// The days and hours an automation may send in (`quiet_hours`): step 2 of
// the builder and Settings show the same control. Off, it may send at any
// hour the engine allows; on, anything due outside the window waits for the
// next one (nextAllowedSendTime).

const b = useBuilder()
const t = useT()
const quiet = computed(() => b.draft.value.rule.quiet_hours)
function setQuiet(patch: Partial<{ from: string; to: string; days: number[] }>) {
  b.updateRule({ quiet_hours: { ...(quiet.value ?? DEFAULT_QUIET_HOURS), ...patch } })
}
function toggleDay(d: number) {
  const days = new Set(quiet.value?.days ?? [])
  if (days.has(d)) days.delete(d)
  else days.add(d)
  setQuiet({ days: [...days].sort() })
}
const TIMES = Array.from({ length: 33 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
</script>

<template>
  <div class="flex flex-col">
    <SettingsSwitchRow
      :model-value="!!quiet"
      :divided="false"
      :title="quietHoursText(t, quiet ?? DEFAULT_QUIET_HOURS)"
      :description="t('In the clinic\'s time zone. Anything due outside it waits for the next window.', 'En la zona horaria de la sede. Lo que caiga fuera espera al siguiente hueco.')"
      data-test="quiet-hours-toggle"
      @update:model-value="b.updateRule({ quiet_hours: $event ? { ...DEFAULT_QUIET_HOURS } : null })"
    />
    <div v-if="quiet" class="flex flex-col gap-3 border-t border-line-row py-3">
      <div class="flex flex-wrap items-center gap-2 text-[13px] text-ink-700">
        {{ t('Between', 'Entre') }}
        <select :class="[FIELD, 'w-24']" :value="quiet.from" :aria-label="t('From', 'Desde')" data-test="quiet-hours-from" @change="setQuiet({ from: ($event.target as HTMLSelectElement).value })">
          <option v-for="tm in TIMES" :key="tm" :value="tm">{{ clockLabel(tm) }}</option>
        </select>
        {{ t('and', 'y') }}
        <select :class="[FIELD, 'w-24']" :value="quiet.to" :aria-label="t('To', 'Hasta')" data-test="quiet-hours-to" @change="setQuiet({ to: ($event.target as HTMLSelectElement).value })">
          <option v-for="tm in TIMES" :key="tm" :value="tm">{{ clockLabel(tm) }}</option>
        </select>
      </div>
      <div class="flex flex-wrap gap-1.5" role="group" :aria-label="t('Days', 'Días')">
        <button
          v-for="d in 7"
          :key="d"
          type="button"
          class="h-8 rounded-ctl border px-3 text-[12.5px] font-normal capitalize touch:h-11"
          :class="(quiet.days ?? []).includes(d) ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-line bg-surface text-ink-muted'"
          :aria-pressed="(quiet.days ?? []).includes(d)"
          :data-test="`quiet-day-${d}`"
          @click="toggleDay(d)"
        >{{ weekdayName(t, d).slice(0, 3) }}</button>
      </div>
    </div>
  </div>
</template>
