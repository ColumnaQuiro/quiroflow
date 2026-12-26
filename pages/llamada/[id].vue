<script setup lang="ts">
// The professional's call, alone in a window of its own: opened from the
// visit's screen (pages/videoconsulta/[id].vue), where the note, the history
// and "Terminar" are. It stays up while they move around the app or change
// account: once in, the call needs only Daily's token, and nothing reloads
// this page by itself (plugins/saved-logins.client.ts).
definePageMeta({ layout: false })

const route = useRoute()
const id = String(route.params.id ?? '')
const supabase = useSupabaseClient()
const t = useT()

const phase = ref<'opening' | 'in_call' | 'left' | 'ended' | 'failed'>('opening')
const call = ref<{ url: string; token: string } | null>(null)
const error = ref('')

async function start() {
  phase.value = 'opening'
  error.value = ''
  try {
    const r = await useStaffFetch<{ url: string; token: string }>(`/api/video/${id}/start`, { method: 'POST' })
    // "Terminar" may have been pressed while this was on its way.
    if (phase.value !== 'opening') return
    call.value = { url: r.url, token: r.token }
    phase.value = 'in_call'
  } catch (e: any) {
    const status = e?.statusCode
    fail(
      status === 503
        ? t('Video calls are not switched on yet. Write to QuiroFlow.', 'Las videoconsultas todavía no están activadas. Escribe a QuiroFlow.')
        : status === 404
          ? t('This visit belongs to another account. Change to it in QuiroFlow and try again.', 'Esta cita es de otra cuenta. Cambia a esa cuenta en QuiroFlow y vuelve a intentarlo.')
          : status === 409
            ? t('This visit was cancelled or is no longer a video call.', 'Esta cita está anulada o ya no es una videoconsulta.')
            : t('The call could not be opened. Try again.', 'No se ha podido abrir la llamada. Vuelve a intentarlo.'),
    )
  }
}
function fail(message: string) {
  call.value = null
  error.value = message
  phase.value = 'failed'
}
function onLeft() {
  // Left from Daily's own button: the call stays open for the patient.
  if (phase.value !== 'in_call') return
  call.value = null
  phase.value = 'left'
}
function onCallError() {
  if (phase.value === 'in_call') fail(t('The call was cut off. Start it again.', 'Se ha cortado la llamada. Vuelve a empezarla.'))
}
function close() {
  call.value = null
  phase.value = 'ended'
  // Refused for a page the person opened by hand; the text says it is over.
  window.close()
}

let channel: BroadcastChannel | null = null
const send = (message: VideoCallMessage) => channel?.postMessage(message)
const sayClosed = () => send('closed')
onMounted(async () => {
  channel = new BroadcastChannel(videoCallName(id))
  channel.onmessage = (e: MessageEvent<VideoCallMessage>) => {
    if (e.data === 'ping' && phase.value !== 'ended') send('open')
    else if (e.data === 'end' || e.data === 'takeover') close()
  }
  send('takeover')
  send('open')
  window.addEventListener('pagehide', sayClosed)

  // Starting a finished visit's call opens it again for the patient, so a
  // window the browser restores the next day must not do it by itself.
  const { data } = await supabase.from('video_visits').select('ended_at').eq('appointment_id', id).maybeSingle()
  if (phase.value !== 'opening') return
  if (data?.ended_at) phase.value = 'ended'
  else await start()
})
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', sayClosed)
  sayClosed()
  channel?.close()
  channel = null
})
</script>

<template>
  <div class="flex h-screen flex-col bg-[#18181b]" data-cy="video-window" :data-phase="phase">
    <VideoCallFrame v-if="call" :url="call.url" :token="call.token" :lang="t('en', 'es')" @left="onLeft" @error="onCallError" />
    <div v-else class="m-auto flex max-w-sm flex-col items-center gap-4 px-6 text-center">
      <p v-if="phase === 'opening'" class="text-[14.5px] text-white/85">{{ t('Opening…', 'Abriendo…') }}</p>
      <template v-else>
        <p class="text-[14.5px] text-white/85" :role="phase === 'failed' ? 'alert' : undefined" data-cy="video-window-message">
          {{ phase === 'failed' ? error : phase === 'ended' ? t('The video call has ended.', 'La videoconsulta ha terminado.') : t('You have left the call. The patient can still be in it.', 'Has salido de la llamada. El paciente puede seguir dentro.') }}
        </p>
        <UiBtn size="lg" data-cy="video-window-start" @click="start">{{ t('Go back into the call', 'Volver a la llamada') }}</UiBtn>
      </template>
    </div>
  </div>
</template>
