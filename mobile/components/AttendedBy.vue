<script setup lang="ts">
// «Atendido por» in the visit's sheet, for a type seen by whoever is on duty
// («Sala abierta»): the web's components/calendar/AttendedBy.vue, for a thumb.
// Charging asks for it when nobody has said who saw them (`asking`).
import type { AttendedRow } from '../../utils/attendVisit'

const props = defineProps<{
  appointment: { id: string; status: string; starts_at: string; practitioner_id: string | null; flow_with_practitioner_at?: string | null; practitioner_by_flow?: boolean | null }
  practitioners: { id: string; full_name: string }[]
  me: string | null
  isToday: boolean
  timeLabel: (iso: string) => string
  asking?: boolean
  readOnly?: boolean
}>()
const emit = defineEmits<{ changed: [row: AttendedRow] }>()
const t = useT()
const { busy, error, who, pressedAt, byFlow, canAttend, choose, attend } = useAttendedBy({
  supabase: useSupabaseClient(),
  t,
  visit: () => props.appointment,
  practitioners: () => props.practitioners,
  me: () => props.me,
  isToday: () => props.isToday,
  onChanged: (row) => emit('changed', row),
})
const pressedLabel = computed(() => (pressedAt.value ? props.timeLabel(pressedAt.value) : ''))
const box = ref<HTMLElement | null>(null)
watch(() => props.asking, (asking) => asking && box.value?.scrollIntoView({ block: 'nearest' }))
</script>

<template>
  <div ref="box" class="flex flex-col gap-1.5 pt-4" data-cy="attended-by">
    <div class="flex items-end gap-2">
      <label class="flex min-w-0 flex-1 flex-col gap-1.5 text-[13px] text-ink-muted">
        {{ t('Seen by', 'Atendido por') }}
        <select
          :value="who"
          :disabled="readOnly || busy"
          class="h-12 w-full rounded-[12px] border bg-surface px-3 text-[16px] text-ink-900 disabled:text-ink-600"
          :class="asking && !who ? 'border-danger-border' : 'border-line-control'"
          :aria-invalid="(asking && !who) || undefined"
          data-cy="attended-by-select"
          @change="choose(($event.target as HTMLSelectElement).value)"
        >
          <option value="" disabled>{{ t('Nobody yet', 'Nadie todavía') }}</option>
          <option v-for="p in practitioners" :key="p.id" :value="p.id">{{ p.full_name }}</option>
        </select>
      </label>
      <button v-if="canAttend && !readOnly" type="button" class="flex h-12 shrink-0 items-center rounded-[12px] border border-line-control px-4 text-[15px] text-ink-900 active:bg-surface-subtle disabled:opacity-60" :disabled="busy" data-cy="attended-by-attend" @click="attend">{{ t('See patient', 'Atender') }}</button>
    </div>
    <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    <p v-else-if="asking && !who" role="alert" class="text-[13px] text-danger-text" data-cy="attended-by-asking">{{ t('Say who saw them before charging.', 'Di quién le ha atendido antes de cobrar.') }}</p>
    <p v-else-if="pressedAt && byFlow" class="text-[13px] text-ink-muted" data-cy="attended-by-pressed">{{ t(`Pressed “See patient” at ${pressedLabel}`, `Pulsó «Atender» a las ${pressedLabel}`) }}</p>
    <p v-else-if="pressedAt" class="text-[13px] text-ink-muted" data-cy="attended-by-pressed">{{ t(`On the table since ${pressedLabel}`, `En camilla desde las ${pressedLabel}`) }}</p>
  </div>
</template>
