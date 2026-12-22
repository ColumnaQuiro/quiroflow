<script setup lang="ts">
// «Atendido por» in a visit's window, for a type seen by whoever is on duty
// («Sala abierta», design canvas WKR1feYffPRc38wdWyRzSv, piece 4): booked with
// nobody, it becomes the practitioner's who presses «Atender» -- its note, the
// reports and the commissions with it -- and whoever charges it can say who it
// was, or put it right. Charging asks for it when nobody has said (`asking`).
//
// «Atender» only writes flow_with_practitioner_at: the database puts the name
// (appointments_attended_on_duty), the same from any screen.
const props = defineProps<{
  appointment: {
    id: string
    status: string
    starts_at: string
    practitioner_id: string | null
    flow_with_practitioner_at?: string | null
    practitioner_by_flow?: boolean | null
    team_members?: { full_name: string | null } | null
  }
  teamMembers: { id: string; full_name: string }[]
  /** Charging was pressed and nobody has said who saw them. */
  asking?: boolean
  readOnly?: boolean
}>()
const emit = defineEmits<{ changed: [] }>()
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()

const me = computed(() => store.teamMember?.id ?? '')
const { busy, error, who, pressedAt, byFlow, canAttend, choose, attend } = useAttendedBy({
  supabase,
  t,
  visit: () => props.appointment,
  practitioners: () => props.teamMembers,
  me: () => me.value,
  isToday: () => new Date(props.appointment.starts_at).toDateString() === new Date().toDateString(),
  onChanged: () => emit('changed'),
})
const pressedLabel = computed(() => (pressedAt.value ? formatTime(pressedAt.value) : ''))
// Somebody no longer on the team still has their name on the visits they saw.
const names = computed(() => {
  const id = props.appointment.practitioner_id
  const listed = props.teamMembers.map((m) => ({ id: m.id, name: m.full_name }))
  return id && !listed.some((m) => m.id === id) ? [{ id, name: props.appointment.team_members?.full_name ?? '' }, ...listed] : listed
})
const box = ref<HTMLElement | null>(null)
watch(() => props.asking, (asking) => asking && box.value?.scrollIntoView({ block: 'nearest' }))
</script>

<template>
  <div ref="box" class="flex flex-col gap-1.5" data-cy="attended-by">
    <div class="flex items-end gap-2">
      <label class="flex min-w-0 flex-1 flex-col gap-1.5 text-[12.5px] text-ink-600">
        {{ t('Seen by', 'Atendido por') }}
        <select
          :value="who"
          :disabled="readOnly || busy"
          class="h-10 w-full rounded-ctl border bg-surface px-2.5 text-[13.5px] text-ink-900 disabled:text-ink-600 touch:h-11"
          :class="asking && !who ? 'border-danger-border' : 'border-line-control'"
          :aria-invalid="(asking && !who) || undefined"
          data-cy="attended-by-select"
          @change="choose(($event.target as HTMLSelectElement).value)"
        >
          <option value="" disabled>{{ t('Nobody yet', 'Nadie todavía') }}</option>
          <option v-for="m in names" :key="m.id" :value="m.id">{{ m.name }}</option>
        </select>
      </label>
      <UiBtn v-if="canAttend && !readOnly" variant="secondary" class="!h-10 touch:!h-11" :disabled="busy" data-cy="attended-by-attend" @click="attend">{{ t('See patient', 'Atender') }}</UiBtn>
    </div>
    <p v-if="error" role="alert" class="text-[12px] text-danger-text">{{ error }}</p>
    <p v-else-if="asking && !who" role="alert" class="text-[12px] text-danger-text" data-cy="attended-by-asking">{{ t('Say who saw them before charging.', 'Di quién le ha atendido antes de cobrar.') }}</p>
    <p v-else-if="pressedAt && byFlow" class="text-[12px] text-ink-muted" data-cy="attended-by-pressed">{{ t(`Pressed “See patient” at ${pressedLabel}`, `Pulsó «Atender» a las ${pressedLabel}`) }}</p>
    <p v-else-if="pressedAt" class="text-[12px] text-ink-muted" data-cy="attended-by-pressed">{{ t(`On the table since ${pressedLabel}`, `En camilla desde las ${pressedLabel}`) }}</p>
  </div>
</template>
