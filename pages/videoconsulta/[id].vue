<script setup lang="ts">
// The professional's side of a video visit: the call on the left, and on the
// right the same patient, note (with the clinic's note templates) and
// history as Mi día, in one column. The patient waits at /v/<code> until
// "Empezar" here opens the call; "Terminar" signs the note as Mi día does,
// closes the call for both, and opens the visit's window in the calendar to
// charge it and give the next appointment.
import { formatTime } from '~/utils/billing'

const route = useRoute()
const id = String(route.params.id ?? '')
const supabase = useSupabaseClient()
const t = useT()
// In the reader's language: billing's own formatWeekdayDate defaults to Spanish.
const { formatWeekdayDate } = useDates()
const { showToast } = useToast()

interface VideoRow { join_code: string; started_at: string | null; patient_joined_at: string | null; ended_at: string | null }
interface Visit {
  id: string
  patient_id: string
  room_id: string | null
  appointment_type_id: string | null
  starts_at: string
  ends_at: string
  status: string
  note: string | null
  deleted_at: string | null
  patients: { first_name: string; last_name: string | null } | null
  appointment_types: { name: string; color: string; visit_mode: string } | null
}

const loading = ref(true)
const visit = ref<Visit | null>(null)
const video = ref<VideoRow | null>(null)

async function load() {
  const { data } = await supabase
    .from('appointments')
    .select('id, patient_id, room_id, appointment_type_id, starts_at, ends_at, status, note, deleted_at, patients(first_name, last_name), appointment_types(name, color, visit_mode), video_visits(join_code, started_at, patient_joined_at, ended_at)')
    .eq('id', id)
    .maybeSingle()
  if (data) {
    const { video_visits: vv, ...rest } = data as unknown as Visit & { video_visits: VideoRow | VideoRow[] | null }
    visit.value = rest
    // One-to-one on appointment_id: PostgREST may embed an object or a list.
    video.value = (Array.isArray(vv) ? vv[0] : vv) ?? null
  }
  loading.value = false
}

// The call.
const call = ref<{ url: string; token: string } | null>(null)

// Whether the patient is in the waiting room, read every few seconds until
// the call starts. Once it has, Daily's own screen shows who is there.
async function refreshVideo() {
  const { data } = await supabase.from('video_visits').select('join_code, started_at, patient_joined_at, ended_at').eq('appointment_id', id).maybeSingle()
  if (data) video.value = data as VideoRow
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  await load()
  timer = setInterval(() => {
    if (!call.value) refreshVideo()
  }, 5000)
})
onBeforeUnmount(() => clearInterval(timer))

const patientName = computed(() => [visit.value?.patients?.first_name, visit.value?.patients?.last_name].filter(Boolean).join(' '))
const when = computed(() => (visit.value ? `${formatWeekdayDate(visit.value.starts_at)} · ${formatTime(visit.value.starts_at)}–${formatTime(visit.value.ends_at)}` : ''))
const visitMeta = computed(() => [visit.value?.appointment_types?.name, t('Video call', 'Videoconsulta')].filter(Boolean).join(' · '))
const patientLink = computed(() => (video.value && import.meta.client ? `${window.location.origin}/v/${video.value.join_code}` : ''))
const cancelled = computed(() => !!visit.value && (!!visit.value.deleted_at || visit.value.status === 'cancelled' || visit.value.status === 'no_show'))

const starting = ref(false)
const startError = ref('')
async function start() {
  starting.value = true
  startError.value = ''
  try {
    const r = await useStaffFetch<{ url: string; token: string }>(`/api/video/${id}/start`, { method: 'POST' })
    call.value = { url: r.url, token: r.token }
    void refreshVideo()
  } catch (e: any) {
    startError.value = e?.statusCode === 503
      ? t('Video calls are not switched on yet. Write to QuiroFlow.', 'Las videoconsultas todavía no están activadas. Escribe a QuiroFlow.')
      : t('The call could not be opened. Try again.', 'No se ha podido abrir la llamada. Vuelve a intentarlo.')
  } finally {
    starting.value = false
  }
}
function onCallLeft() {
  // Left from Daily's own button: the call stays open for the patient and can
  // be entered again. "Terminar" is what ends it.
  call.value = null
}

async function copyLink() {
  if (!patientLink.value) return
  try {
    await navigator.clipboard.writeText(patientLink.value)
    showToast(t('Patient link copied', 'Enlace del paciente copiado'))
  } catch {
    showToast(patientLink.value, 'info', 8000)
  }
}

// Terminar: the note is signed and the visit completed exactly as on Mi día
// (PractitionerMyDayPatientView emits done), then the call is closed.
const viewRef = ref<{ finish: () => Promise<void>; signing: boolean; readOnlyCalendar: boolean } | null>(null)
const ending = ref(false)
async function finish() {
  if (!viewRef.value) return
  ending.value = true
  try {
    await viewRef.value.finish()
  } finally {
    ending.value = false
  }
}
async function onDone(completed: boolean) {
  call.value = null
  try {
    await useStaffFetch(`/api/video/${id}/end`, { method: 'POST' })
  } catch {
    // The room expires by itself an hour after the visit.
  }
  showToast(t('Video call finished', 'Videoconsulta terminada'))
  // Its window in the calendar: charge it and give the next appointment.
  await navigateTo(completed ? `/calendar?appointment=${id}` : '/practitioner')
}
const finishLabel = computed(() => (viewRef.value?.signing || ending.value ? t('Finishing…', 'Terminando…') : t('Finish', 'Terminar')))
</script>

<template>
  <div class="flex h-full flex-col bg-surface">
    <div v-if="loading" class="p-8"><UiSkeleton class="h-10 w-80 rounded-ctl" /></div>

    <div v-else-if="!visit" class="p-8 text-[14px] text-ink-700" data-cy="video-staff-missing">{{ t('This visit does not exist or you cannot see it.', 'Esta cita no existe o no puedes verla.') }}</div>

    <div v-else-if="!video || visit.appointment_types?.visit_mode !== 'online'" class="p-8 text-[14px] text-ink-700" data-cy="video-staff-not-online">
      {{ t('This visit is not a video call: its type is done at the clinic.', 'Esta cita no es una videoconsulta: su tipo se hace en la clínica.') }}
    </div>

    <template v-else>
      <!-- Who, when, and the two actions. -->
      <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-5 py-3">
        <div class="min-w-0">
          <h1 class="truncate text-[16px] font-semibold text-ink-900" data-cy="video-staff-patient">{{ patientName }}</h1>
          <p class="text-[12.5px] text-ink-muted2">{{ visitMeta }} · {{ when }}</p>
        </div>
        <div class="ml-auto flex items-center gap-2">
          <button
            type="button"
            class="flex h-9 items-center gap-2 rounded-ctl px-3 text-[13px] text-ink-700 hover:bg-surface-subtle touch:h-11"
            :title="patientLink"
            data-cy="video-staff-copy-link"
            @click="copyLink"
          >
            <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 013.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 014.5 9l1-1" stroke-linecap="round" /></svg>
            {{ t('Patient link', 'Enlace del paciente') }}
          </button>
          <button
            v-if="!cancelled"
            type="button"
            class="flex h-9 items-center rounded-ctl bg-brand px-4 text-[13px] text-brand-on disabled:opacity-60 touch:h-11"
            :disabled="ending || viewRef?.signing"
            data-cy="video-staff-finish"
            @click="finish"
          >{{ finishLabel }}</button>
        </div>
      </header>

      <div class="flex min-h-0 flex-1 flex-col lg:flex-row">
        <!-- The call. -->
        <section class="relative flex min-h-[360px] min-w-0 flex-1 flex-col bg-[#18181b]" :aria-label="t('Video call', 'Videoconsulta')">
          <VideoCallFrame v-if="call" :url="call.url" :token="call.token" :lang="t('en', 'es')" @left="onCallLeft" @error="startError = t('The call was cut off. Start it again.', 'Se ha cortado la llamada. Vuelve a empezarla.')" />
          <div v-else class="m-auto flex max-w-sm flex-col items-center gap-4 px-6 text-center" data-cy="video-staff-lobby">
            <p v-if="cancelled" class="text-[14.5px] text-white/80">{{ t('This visit was cancelled.', 'Esta cita está anulada.') }}</p>
            <template v-else>
              <p class="text-[14.5px] text-white/85" data-cy="video-staff-patient-state">
                <span class="mr-1.5 inline-block size-2 rounded-full align-middle" :class="video.patient_joined_at ? 'bg-emerald-400' : 'bg-white/30'" aria-hidden="true" />
                {{ video.patient_joined_at
                  ? t('The patient has opened the waiting room.', 'El paciente ha abierto la sala de espera.')
                  : t('The patient has not opened their link yet.', 'El paciente aún no ha abierto su enlace.') }}
              </p>
              <button
                type="button"
                class="flex h-11 items-center gap-2 rounded-ctl bg-white px-5 text-[14px] text-[#18181b] disabled:opacity-60"
                :disabled="starting"
                data-cy="video-staff-start"
                @click="start"
              >
                <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="1.5" y="4" width="9" height="8" rx="1.5" /><path d="M10.5 7l4-2.5v7l-4-2.5" stroke-linejoin="round" /></svg>
                {{ starting ? t('Opening…', 'Abriendo…') : video.started_at ? t('Go back into the call', 'Volver a la llamada') : t('Start the video call', 'Empezar videoconsulta') }}
              </button>
              <p class="text-[12.5px] text-white/55">{{ t('The patient goes in when you start. Nothing is recorded.', 'El paciente entra cuando empiezas. No se graba nada.') }}</p>
            </template>
            <p v-if="startError" role="alert" class="text-[12.5px] text-red-300">{{ startError }}</p>
          </div>
        </section>

        <!-- The patient, today's note and the history, as on Mi día. -->
        <aside class="min-h-0 w-full shrink-0 overflow-y-auto border-line bg-surface lg:w-[min(46vw,620px)] lg:border-l" :aria-label="t('Patient', 'Paciente')" data-cy="video-staff-notes">
          <PractitionerMyDayPatientView
            :key="visit.id"
            ref="viewRef"
            :appointment="visit"
            :visit-meta="visitMeta"
            :appointment-note="visit.note"
            :patient-name="patientName"
            pinned-patient
            stacked
            @done="onDone"
          />
        </aside>
      </div>
    </template>
  </div>
</template>
