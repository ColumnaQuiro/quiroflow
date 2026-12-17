<script setup lang="ts">
// The patient's next visit, opened from a chat's "Próxima: …" (9 Dec 2026,
// canvas 07d04a5d "A"). A patient who writes about their visit nearly always
// wants it moved or called off, and that link used to open the visit screen
// -- the note of a visit that has not happened -- with neither on it. So a
// short sheet over the chat instead: when it is, and the two things done to
// it from a conversation, then what else they have booked.
//
//   Mover             the Calendar tab placing it (usePlaceInCalendar), which
//                     comes back here when it is put down; the clinic's own
//                     change notice goes out as from anywhere else
//   Cancelar la cita  CancelVisitSheet: fee, prepaid money, the waitlist
//   Sus próximas citas  the rest, each with Mover
//   Abrir la visita · Ver en el calendario   the visit screen as before, and
//                     the Calendar on its day
//
// No "Confirmar": the patient confirms by replying to the reminder, and the
// desk can still mark it from the visit's own window. Deleting is not here
// either -- a visit booked by mistake is not what a chat is about.
import { appointmentStage, isUnconfirmedStage } from '../../utils/appointmentStage'

const props = defineProps<{ patientId: string; patientName: string }>()
const emit = defineEmits<{
  close: []
  /** Cancelled through CancelVisitSheet: what was done, for the chat's notice. */
  cancelled: [message: string]
}>()

const t = useT()
const supabase = useSupabaseClient()
const { context, restricted } = usePractitionerContext()
const { place } = usePlaceInCalendar()
const tz = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
// As the chat's own "Reservar": a read-only calendar, or a role with no
// calendar, only looks.
const canChange = computed(
  () => !!context.value && !restricted('calendar_read_only') && (context.value.isOwner || context.value.permissions.calendar_scope !== 'none'),
)

interface Visit {
  id: string
  patient_id: string
  clinic_id: string | null
  starts_at: string
  ends_at: string
  status: string
  confirmation_status: string | null
  source: string | null
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  practitioner_id: string | null
  appointment_type_id: string | null
  appointment_types: { name: string } | null
}
const visits = ref<Visit[]>([])
const names = ref<Record<string, string>>({})
const loading = ref(true)
const failed = ref(false)

// Booked and still to come, as useNextVisit reads the one in the header.
onMounted(async () => {
  const { data, error } = await supabase
    .from('appointments')
    .select('id, patient_id, clinic_id, starts_at, ends_at, status, confirmation_status, source, checked_in_at, flow_with_practitioner_at, flow_checkout_at, practitioner_id, appointment_type_id, appointment_types(name)')
    .eq('patient_id', props.patientId)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .gt('starts_at', new Date().toISOString())
    .order('starts_at')
    .limit(6)
  if (error) {
    failed.value = true
    loading.value = false
    return
  }
  visits.value = (data ?? []) as unknown as Visit[]
  // Who sees them: one read for the practitioners named, not an embed --
  // appointments has more than one key to team_members.
  const ids = [...new Set(visits.value.map((v) => v.practitioner_id).filter((x): x is string => !!x))]
  if (ids.length) {
    const { data: people } = await supabase.from('team_members').select('id, full_name').in('id', ids)
    names.value = Object.fromEntries(((people ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name ?? '']))
  }
  loading.value = false
})

const next = computed(() => visits.value[0] ?? null)
const rest = computed(() => visits.value.slice(1))
const unconfirmed = computed(() => !!next.value && isUnconfirmedStage(appointmentStage(next.value)))

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const timeLabel = (iso: string) => clockLabel(clinicTimeLabel(new Date(iso), tz.value))
// "Jueves 11 dic · 10:30 – 11:00", as the visit's own window says it.
const whenLine = (v: Visit) => {
  const day = new Date(v.starts_at).toLocaleDateString(locale.value, { weekday: 'long', day: 'numeric', month: 'short', timeZone: tz.value }).replace('.', '').replace(',', '')
  return `${capital(day)} · ${timeLabel(v.starts_at)} – ${timeLabel(v.ends_at)}`
}
// "Ajuste · 30 min · <profesional>"
const whatLine = (v: Visit) => {
  const minutes = Math.round((Date.parse(v.ends_at) - Date.parse(v.starts_at)) / 60000)
  return [v.appointment_types?.name ?? t('Appointment', 'Cita'), `${minutes} min`, v.practitioner_id ? names.value[v.practitioner_id] : null].filter(Boolean).join(' · ')
}
// "Jue 18 dic · 10:30"
const shortWhen = (v: Visit) =>
  `${capital(new Date(v.starts_at).toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz.value }).replace(/\./g, '').replace(',', ''))} · ${timeLabel(v.starts_at)}`
const dayOf = (v: Visit) => clinicDateOf(new Date(v.starts_at), tz.value)

// Placing it on the Calendar tab, which comes back to this chat when done.
function move(v: Visit) {
  emit('close')
  void place({ patientId: v.patient_id, typeId: v.appointment_type_id, practitionerId: v.practitioner_id, day: dayOf(v), move: v.id })
}

const cancelOpen = ref(false)
function onCancelled(message: string) {
  cancelOpen.value = false
  emit('cancelled', message)
  emit('close')
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="inbox-visit-sheet" v-backdrop-close="() => emit('close')">
    <div
      v-sheet-drag="() => emit('close')"
      class="relative flex max-h-[calc(100%-24px)] w-full flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-popover md:max-h-[88%] md:max-w-[480px] md:rounded-[18px]"
      role="dialog"
      aria-modal="true"
      :aria-label="t(`Next visit · ${patientName}`, `Próxima cita · ${patientName}`)"
    >
      <div class="mx-auto mb-1 mt-2 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <div class="min-h-0 flex-1 overflow-y-auto px-5 pb-2 pt-3">
        <AppSkeletonList v-if="loading" :rows="3" />
        <p v-else-if="failed" class="py-6 text-[14px] text-ink-muted" role="alert">{{ t('Could not load their visits.', 'No se pudieron cargar sus citas.') }}</p>
        <p v-else-if="!next" class="py-6 text-[14px] text-ink-muted" data-cy="inbox-visit-none">{{ t('They have no visit booked any more.', 'Ya no tiene ninguna cita reservada.') }}</p>
        <template v-else>
          <p class="text-[12.5px] text-ink-muted" data-cy="inbox-visit-label">
            {{ unconfirmed ? t('Next visit · unconfirmed', 'Próxima cita · sin confirmar') : t('Next visit', 'Próxima cita') }}
          </p>
          <h2 class="pt-0.5 text-[21px] font-semibold leading-tight tracking-[-0.015em] text-ink-900 tabular-nums" data-cy="inbox-visit-when">{{ whenLine(next) }}</h2>
          <p class="pt-1 text-[14px] text-ink-muted" data-cy="inbox-visit-what">{{ whatLine(next) }}</p>

          <div v-if="canChange" class="grid grid-cols-2 gap-2 pt-[18px]">
            <button type="button" class="flex h-[52px] items-center justify-center rounded-[14px] bg-brand text-[15px] font-medium text-brand-on active:bg-brand-hover" data-cy="inbox-visit-move" @click="move(next)">
              {{ t('Move', 'Mover') }}
            </button>
            <button type="button" class="flex h-[52px] items-center justify-center rounded-[14px] border border-line-control text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="inbox-visit-cancel" @click="cancelOpen = true">
              {{ t('Cancel the visit', 'Cancelar la cita') }}
            </button>
          </div>

          <section v-if="rest.length" :aria-label="t('Their upcoming visits', 'Sus próximas citas')" class="pt-6">
            <h3 class="pb-0.5 text-[13px] text-ink-muted">{{ t('Their upcoming visits', 'Sus próximas citas') }}</h3>
            <ul data-cy="inbox-visit-futures">
              <li v-for="v in rest" :key="v.id" class="flex min-h-12 items-center gap-2 border-b border-line-row">
                <span class="min-w-0 flex-1 truncate text-[14.5px] tabular-nums text-ink-900">{{ shortWhen(v) }} <span class="text-ink-muted">· {{ v.appointment_types?.name ?? t('Appointment', 'Cita') }}</span></span>
                <button
                  v-if="canChange"
                  type="button"
                  class="-mr-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle"
                  :title="t('Move', 'Mover')"
                  :aria-label="t(`Move the visit on ${shortWhen(v)}`, `Mover la cita del ${shortWhen(v)}`)"
                  :data-cy="`inbox-visit-move-${v.id}`"
                  @click="move(v)"
                >
                  <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M6 10h4M8.5 8.5L10 10l-1.5 1.5" /></svg>
                </button>
              </li>
            </ul>
          </section>
        </template>
      </div>

      <!-- Where to go for more: the visit screen, as the link used to open, and its day -->
      <div v-if="next" class="flex shrink-0 items-center px-3 pt-1" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)">
        <NuxtLink :to="`/calendar/${next.id}`" class="flex h-11 flex-1 items-center justify-center text-[14px] text-ink-900" data-cy="inbox-visit-open" @click="emit('close')">{{ t('Open the visit', 'Abrir la visita') }}</NuxtLink>
        <span class="h-4 w-px bg-line" aria-hidden="true" />
        <NuxtLink :to="{ path: '/calendar', query: next.practitioner_id ? { day: dayOf(next), practitioner: next.practitioner_id } : { day: dayOf(next) } }" class="flex h-11 flex-1 items-center justify-center text-[14px] text-ink-900" data-cy="inbox-visit-calendar" @click="emit('close')">{{ t('See it in the calendar', 'Ver en el calendario') }}</NuxtLink>
      </div>
      <div v-else class="shrink-0" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)" />
    </div>

    <CancelVisitSheet
      v-if="cancelOpen && next"
      :appointment="{
        id: next.id,
        patient_id: next.patient_id,
        clinic_id: next.clinic_id ?? context?.clinicId ?? null,
        practitioner_id: next.practitioner_id,
        appointment_type_id: next.appointment_type_id,
        starts_at: next.starts_at,
        ends_at: next.ends_at,
        patientName,
        typeName: next.appointment_types?.name ?? null,
        practitionerName: next.practitioner_id ? (names[next.practitioner_id] ?? null) : null,
      }"
      @done="onCancelled"
      @close="cancelOpen = false"
    />
  </div>
</template>
