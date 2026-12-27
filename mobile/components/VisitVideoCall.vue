<script setup lang="ts">
// The videoconsulta of an online visit, for whoever holds it: start it or go
// back in, copy the patient's link, end it. The web opens it at /llamada/<id>,
// behind a web login this app does not share; here the same start route gives
// the call's own address, which opens in the phone's browser as the patient's
// does (components/patient/VideoJoin), and the browser asks for the camera
// and the microphone.
import { openWhenReady } from '../../utils/openWhenReady'

interface VideoRow { join_code: string; started_at: string | null; patient_joined_at: string | null; ended_at: string | null }
const props = defineProps<{ appointmentId: string; status: string }>()
const t = useT()
const supabase = useSupabaseClient()
const authedFetch = useAuthedFetch()
const { ask } = useAppConfirm()
const { showToast } = useToast()

// Read on its own: a visit at the clinic, nearly all of them, shows nothing.
const video = ref<VideoRow | null>(null)
async function refresh() {
  const { data } = await supabase.from('appointments').select('appointment_types(visit_mode), video_visits(join_code, started_at, patient_joined_at, ended_at)').eq('id', props.appointmentId).maybeSingle()
  const row = data as unknown as { appointment_types: { visit_mode: string } | null; video_visits: VideoRow | VideoRow[] | null } | null
  if (!row) return
  // One-to-one on appointment_id: PostgREST may embed an object or a list.
  video.value = row.appointment_types?.visit_mode === 'online' ? ((Array.isArray(row.video_visits) ? row.video_visits[0] : row.video_visits) ?? null) : null
}
// Whether the patient is waiting, while the visit is on screen.
let timer: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  await refresh()
  if (video.value) timer = setInterval(refresh, 10_000)
})
onBeforeUnmount(() => clearInterval(timer))

const underway = computed(() => !!video.value?.started_at && !video.value.ended_at)
// Offered while the visit is booked, as on the web, or to get out of a call left open.
const live = computed(() => !!video.value && (props.status === 'booked' || (props.status === 'completed' && underway.value)))
const state = computed(() => {
  const v = video.value
  if (v?.ended_at) return t('The video call has ended.', 'La videoconsulta ha terminado.')
  return v?.patient_joined_at ? t('The patient has opened the waiting room.', 'El paciente ha abierto la sala de espera.') : t('The patient has not opened their link yet.', 'El paciente aún no ha abierto su enlace.')
})

const busy = ref(false)
const error = ref('')
async function start() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const opened = await openWhenReady(async () => {
      const r = await authedFetch<{ url: string; token: string }>(`/api/video/${props.appointmentId}/start`, { method: 'POST' })
      return `${r.url}?t=${encodeURIComponent(r.token)}`
    })
    if (!opened) error.value = t('The call could not be opened. Try again.', 'No se ha podido abrir la llamada. Vuelve a intentarlo.')
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode
    error.value =
      status === 503
        ? t('Video calls are not switched on yet. Write to QuiroFlow.', 'Las videoconsultas todavía no están activadas. Escribe a QuiroFlow.')
        : status === 409
          ? t('This visit was cancelled or is no longer a video call.', 'Esta cita está anulada o ya no es una videoconsulta.')
          : t('The call could not be opened. Try again.', 'No se ha podido abrir la llamada. Vuelve a intentarlo.')
  } finally {
    busy.value = false
    void refresh()
  }
}
async function copyLink() {
  // In the app the page has no web origin of its own, so the link is the web app's.
  const origin = /^https:/.test(window.location.origin) && !/\/\/localhost/.test(window.location.origin) ? window.location.origin : 'https://app.quiroflow.com'
  const link = `${origin}/v/${video.value!.join_code}`
  showToast((await copyText(link)) ? t('Patient link copied', 'Enlace del paciente copiado') : link)
}
async function end() {
  if (busy.value || !(await ask({ title: t('End the video call?', '¿Terminar la videoconsulta?'), body: t('Everyone still in the call is taken out of it.', 'Todos los que sigan en la llamada saldrán de ella.'), confirmLabel: t('End the call', 'Terminar la llamada') }))) return
  busy.value = true
  error.value = ''
  try {
    await authedFetch(`/api/video/${props.appointmentId}/end`, { method: 'POST' })
  } catch {
    error.value = t('The call could not be ended. Try again.', 'No se ha podido terminar la llamada. Vuelve a intentarlo.')
  } finally {
    busy.value = false
    await refresh()
  }
}
</script>

<template>
  <section v-if="live" class="border-t border-line-row py-2" :aria-label="t('Video call', 'Videoconsulta')" data-cy="visit-video">
    <p class="text-[13px] text-ink-muted" role="status" data-cy="visit-video-state">{{ state }}</p>
    <div class="flex flex-wrap items-center gap-x-5">
      <button type="button" class="flex min-h-11 items-center gap-2 text-[15px] text-ink-900 disabled:opacity-60" :disabled="busy" data-cy="visit-video-start" @click="start">
        <svg class="h-[18px] w-[18px] shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="1.5" y="4" width="9" height="8" rx="1.5" /><path d="M10.5 7l4-2.5v7l-4-2.5" stroke-linejoin="round" /></svg>
        {{ busy ? t('Opening…', 'Abriendo…') : underway ? t('Go back into the call', 'Volver a la llamada') : t('Start the video call', 'Empezar videoconsulta') }}
      </button>
      <button type="button" class="min-h-11 text-[14px] text-ink-700" data-cy="visit-video-copy" @click="copyLink">{{ t('Copy the patient link', 'Copiar el enlace del paciente') }}</button>
      <button v-if="underway" type="button" class="min-h-11 text-[14px] text-ink-700 disabled:opacity-60" :disabled="busy" data-cy="visit-video-end" @click="end">{{ t('End', 'Terminar') }}</button>
    </div>
    <p v-if="error" class="pb-1 text-[13px] text-danger-text" role="alert">{{ error }}</p>
  </section>
</template>
