<script setup lang="ts">
import { openWhenReady } from '../../utils/openWhenReady'
import type { PatientAppointmentRow } from '../../composables/usePatientAppointments'

// "Entrar a la videoconsulta" on the next visit, in the app and the portal,
// for a visit done by video. It opens the same /v/<code> page the patient's
// messages link to, where they wait until the professional starts. The
// button is live from when the waiting room opens; before that it says when.
const props = defineProps<{ appt: PatientAppointmentRow }>()

const t = useT()
const code = computed(() => {
  const v = props.appt.video_visits
  return (Array.isArray(v) ? v[0]?.join_code : v?.join_code) ?? null
})
const online = computed(() => props.appt.appointment_types?.visit_mode === 'online' && !!code.value && props.appt.status === 'booked')
const opensMinutes = computed(() => props.appt.appointment_types?.video_opens_minutes_before ?? 10)

// Re-read every minute, so the button comes alive on its own.
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => (timer = setInterval(() => (now.value = Date.now()), 60_000)))
onBeforeUnmount(() => clearInterval(timer))
const open = computed(() => now.value >= new Date(props.appt.starts_at).getTime() - opensMinutes.value * 60_000)

function join() {
  // In the app the page has no web origin of its own (capacitor://), so the
  // link is the web app's, as in the messages.
  const origin = import.meta.client && /^https?:/.test(window.location.origin) ? window.location.origin : 'https://app.quiroflow.com'
  openWhenReady(async () => `${origin}/v/${code.value}`)
}
</script>

<template>
  <div v-if="online" class="flex flex-col gap-1.5" data-cy="patient-video-join">
    <button
      type="button"
      class="flex min-h-11 w-full items-center justify-center gap-2 rounded-ctl bg-brand text-[14.5px] font-normal text-brand-on disabled:opacity-60"
      :disabled="!open"
      @click="join"
    >
      <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="1.5" y="4" width="9" height="8" rx="1.5" /><path d="M10.5 7l4-2.5v7l-4-2.5" stroke-linejoin="round" /></svg>
      {{ t('Join the video call', 'Entrar a la videoconsulta') }}
    </button>
    <p v-if="!open" class="text-[12.5px] text-ink-muted">{{ t(`The room opens ${opensMinutes} minutes before.`, `La sala se abre ${opensMinutes} minutos antes.`) }}</p>
  </div>
</template>
