<script setup lang="ts">
// The patient's videoconsulta link, /v/<code>: what an online visit's
// reminder, confirmation and app card point at. No login -- the code is the
// key, good for this one visit. Before the time it says when the room opens;
// then it is a waiting room with their own camera, until the professional
// starts the call and the patient can go in. The professional's side is
// /videoconsulta/<appointment id>.
definePageMeta({ layout: false })
useHead({ title: 'Videoconsulta', meta: [{ name: 'robots', content: 'noindex' }] })

type State = 'cancelled' | 'not_online' | 'too_early' | 'waiting' | 'live' | 'ended'
interface Visit {
  state: State
  available: boolean
  startsAt: string
  endsAt: string
  opensAt: string
  timezone: string | null
  typeName: string | null
  practitionerName: string | null
  clinicName: string | null
  firstName: string | null
}

const route = useRoute()
const code = String(route.params.code ?? '')

const phase = ref<'loading' | 'invalid' | 'ready' | 'in_call' | 'left'>('loading')
const visit = ref<Visit | null>(null)
const call = ref<{ url: string; token: string } | null>(null)
const joining = ref(false)
const error = ref('')

async function refresh() {
  try {
    visit.value = await $fetch<Visit>(`/api/video-call/${code}`)
    if (phase.value === 'loading') phase.value = 'ready'
  } catch (e: any) {
    if (phase.value === 'loading') phase.value = e?.statusCode === 404 ? 'invalid' : 'ready'
  }
}

// Asked every few seconds while waiting, so the button appears the moment
// the professional starts. Not while in the call or once it is over.
let timer: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  await refresh()
  timer = setInterval(() => {
    if (phase.value !== 'ready') return
    const s = visit.value?.state
    if (s === 'ended' || s === 'cancelled' || s === 'not_online') return
    refresh()
  }, 5000)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  stopPreview()
})

// The waiting room shows the patient their own camera, which is also how
// they find out before the visit that the browser may use it.
const preview = ref<HTMLVideoElement | null>(null)
const previewOn = ref(false)
const previewError = ref('')
let stream: MediaStream | null = null
async function startPreview() {
  previewError.value = ''
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
    previewOn.value = true
    await nextTick()
    if (preview.value) preview.value.srcObject = stream
  } catch {
    previewError.value = 'No hemos podido usar la cámara o el micrófono. Revisa los permisos del navegador para esta página.'
  }
}
function stopPreview() {
  stream?.getTracks().forEach((track) => track.stop())
  stream = null
  previewOn.value = false
}

async function join() {
  joining.value = true
  error.value = ''
  try {
    call.value = await $fetch<{ url: string; token: string }>(`/api/video-call/${code}/join`, { method: 'POST' })
    // The call takes the camera over; two holders of it fail on some phones.
    stopPreview()
    phase.value = 'in_call'
  } catch (e: any) {
    error.value = e?.statusCode === 409 ? 'La consulta todavía no ha empezado.' : 'No se ha podido conectar. Inténtalo de nuevo en un momento.'
    refresh()
  } finally {
    joining.value = false
  }
}

function left() {
  phase.value = 'left'
  call.value = null
  refresh()
}

function wallClock(iso: string | undefined, opts: Intl.DateTimeFormatOptions) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('es-ES', { timeZone: visit.value?.timezone || 'Europe/Madrid', ...opts })
}
const when = computed(() => wallClock(visit.value?.startsAt, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))
const opensAt = computed(() => wallClock(visit.value?.opensAt, { hour: '2-digit', minute: '2-digit' }))
const who = computed(() => visit.value?.practitionerName?.split(' ')[0] || 'tu profesional')
</script>

<template>
  <div v-if="phase === 'in_call' && call" class="fixed inset-0 bg-[#18181b]"> <!-- ui-primitives-ok: the video call, the whole screen -->
    <VideoCallFrame :url="call.url" :token="call.token" lang="es" @left="left" @error="error = 'Se ha cortado la llamada. Vuelve a entrar desde el enlace.'" />
  </div>

  <div v-else class="flex min-h-screen items-start justify-center bg-surface-page px-4 py-10 sm:items-center">
    <div class="w-full max-w-md rounded-card border border-line bg-surface p-6 shadow-card" data-cy="video-visit-page">
      <p v-if="phase === 'loading'" class="text-center text-sm text-ink-faint">Cargando…</p>
      <p v-else-if="phase === 'invalid'" class="text-center text-sm text-danger-text" data-cy="video-visit-invalid">Este enlace no es válido.</p>

      <template v-else-if="visit">
        <p class="text-[12.5px] text-ink-muted">{{ visit.clinicName }}</p>
        <h1 class="mt-1 text-[19px] font-semibold leading-snug text-ink-900">
          Videoconsulta{{ visit.practitionerName ? ` con ${visit.practitionerName}` : '' }}
        </h1>
        <p class="mt-1 text-[14px] first-letter:uppercase text-ink-700">{{ when }}{{ visit.typeName ? ` · ${visit.typeName}` : '' }}</p>

        <!-- Over, or nothing to join. -->
        <p v-if="visit.state === 'cancelled'" class="mt-5 text-[14.5px] text-ink-700" data-cy="video-visit-cancelled">Esta cita está anulada. Si quieres otra, escribe a la clínica.</p>
        <p v-else-if="visit.state === 'not_online'" class="mt-5 text-[14.5px] text-ink-700">Esta cita ya no es por videoconsulta: es en la clínica.</p>
        <p v-else-if="visit.state === 'ended' || phase === 'left'" class="mt-5 text-[14.5px] text-ink-700" data-cy="video-visit-ended">
          {{ visit.state === 'ended' ? 'La consulta ha terminado. Gracias.' : 'Has salido de la llamada.' }}
        </p>
        <p v-else-if="!visit.available" class="mt-5 text-[14.5px] text-ink-700">La videoconsulta no está disponible ahora mismo. Escribe a la clínica.</p>

        <!-- Before the room opens. -->
        <div v-else-if="visit.state === 'too_early'" class="mt-5" data-cy="video-visit-too-early">
          <p class="text-[14.5px] text-ink-700">La sala se abre a las {{ opensAt }}. Vuelve a este enlace un poco antes de la hora.</p>
          <p class="mt-3 text-[13.5px] text-ink-muted">Mientras tanto puedes probar la cámara y el micrófono.</p>
        </div>

        <!-- Waiting room, then the call. -->
        <div v-else class="mt-5" data-cy="video-visit-waiting">
          <p v-if="visit.state === 'live'" class="text-[14.5px] font-medium text-ink-900" data-cy="video-visit-live">{{ who }} ya ha empezado la consulta.</p>
          <p v-else class="text-[14.5px] text-ink-700">{{ who === 'tu profesional' ? 'Tu profesional' : who }} te atenderá enseguida. Entrarás cuando empiece la consulta; deja esta página abierta.</p>
          <button
            v-if="visit.state === 'live'"
            type="button"
            class="mt-4 flex min-h-12 w-full items-center justify-center rounded-ctl bg-brand text-[15.5px] font-normal text-brand-on disabled:opacity-60"
            :disabled="joining"
            data-cy="video-visit-join"
            @click="join"
          >
            {{ joining ? 'Conectando…' : 'Entrar a la consulta' }}
          </button>
        </div>

        <p v-if="error" role="alert" class="mt-3 text-[12.5px] text-danger-text">{{ error }}</p>

        <!-- Their own camera, before and while waiting. -->
        <div v-if="visit.available && (visit.state === 'too_early' || visit.state === 'waiting' || visit.state === 'live')" class="mt-5">
          <div v-if="previewOn" class="overflow-hidden rounded-ctl bg-[#18181b]">
            <video ref="preview" autoplay muted playsinline class="aspect-video w-full -scale-x-100 object-cover" data-cy="video-visit-preview" />
          </div>
          <button v-else type="button" class="text-[13.5px] text-ink-700 underline underline-offset-2" data-cy="video-visit-test" @click="startPreview">Probar cámara y micrófono</button>
          <p v-if="previewError" class="mt-2 text-[12.5px] text-danger-text">{{ previewError }}</p>
        </div>

        <p class="mt-6 text-[12px] text-ink-faint">El enlace es solo para esta cita. No se graba nada de la llamada.</p>
      </template>
    </div>
  </div>
</template>
