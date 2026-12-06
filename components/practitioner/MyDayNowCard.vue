<script setup lang="ts">
import { patientAge } from '../../utils/patientAge'
import { pendingFormsLabel } from '../../utils/appointmentStage'
import { openEndedPlanLabel } from '../../utils/planRenewal'

// "Ahora" on Mi Día with nobody open: the one patient to see next, and the
// few things worth knowing before the door opens -- the red flags, where
// they are in their plan, forms still to do. No money: that is the desk's,
// and the checkout's at the end of the visit.
//
// When the clinic marks arrivals and more than one person is waiting, the
// room is listed beside it in arrival order ("En sala"); the card is the one
// who has waited longest.
interface Visit {
  id: string
  patient_id: string
  starts_at: string
  checked_in_at: string | null
  room_id: string | null
  patients: { first_name: string; last_name: string | null; red_flags?: string | null; date_of_birth?: string | null } | null
  appointment_types: { name: string } | null
}

const props = withDefaults(
  defineProps<{
    visit: Visit
    /** Arrived and not yet seen, by arrival order (this visit first). */
    waiting?: Visit[]
    marksArrival?: boolean
    roomName?: string | null
    formsPending?: number
    /** The care plan ends within two visits: review it at this one (utils/planRenewal). */
    renewal?: boolean
    privacyMode?: boolean
    canReadFlags?: boolean
    /** Can change the appointment: offers "No ha venido". */
    canAct?: boolean
    opening?: boolean
  }>(),
  { waiting: () => [], marksArrival: false, roomName: null, formsPending: 0, renewal: false, privacyMode: false, canReadFlags: false, canAct: true, opening: false },
)
const emit = defineEmits<{ start: []; details: []; noShow: []; open: [visit: Visit] }>()
const supabase = useSupabaseClient()
const t = useT()

function hhmm(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
const nameOf = (v: Visit) => `${v.patients?.first_name ?? ''} ${v.patients?.last_name ?? ''}`.trim()
const shortNameOf = (v: Visit) => `${v.patients?.first_name ?? ''} ${(v.patients?.last_name ?? '').split(' ')[0] ?? ''}`.trim()

const kicker = computed(() =>
  props.marksArrival && props.visit.checked_in_at
    ? t(`Now · waiting since ${hhmm(props.visit.checked_in_at)}`, `Ahora · esperando desde las ${hhmm(props.visit.checked_in_at)}`)
    : t('Next', 'Siguiente'),
)
const meta = computed(() => {
  const parts = [hhmm(props.visit.starts_at), props.visit.appointment_types?.name ?? t('No type', 'Sin tipo')]
  if (props.roomName) parts.push(props.roomName)
  const age = patientAge(props.visit.patients?.date_of_birth)
  if (age !== null) parts.push(t(`${age} years`, `${age} años`))
  return parts.join(' · ')
})
const redFlags = computed(() => props.visit.patients?.red_flags?.trim() ?? '')
const flagText = computed(() => (props.canReadFlags ? redFlags.value : t('Red flags on the record', 'Señales rojas en la ficha')))
const flagTitle = computed(() => (props.canReadFlags ? `${t('Red flags', 'Señales rojas')}: ${redFlags.value}` : t('Red flags on the record', 'Señales rojas en la ficha')))

// Where they are in their latest plan, counted as the patient column counts
// it (PatientRail): every visit since the plan started that was neither
// cancelled nor missed, this one included; and how many of the visits left
// are booked.
interface Plan { total_visits: number | null; started_at: string }
interface PlanVisit { starts_at: string; status: string }
const plan = ref<Plan | null>(null)
const visits = ref<PlanVisit[]>([])
let token = 0
async function loadPlan() {
  const my = ++token
  const [{ data: plans }, { data: appts }] = await Promise.all([
    supabase.from('care_plans').select('total_visits, started_at').eq('patient_id', props.visit.patient_id).order('created_at', { ascending: false }).limit(1),
    supabase.from('appointments').select('starts_at, status').eq('patient_id', props.visit.patient_id).is('deleted_at', null).order('starts_at'),
  ])
  if (my !== token) return
  plan.value = (plans as Plan[] | null)?.[0] ?? null
  visits.value = (appts as PlanVisit[] | null) ?? []
}
watch(() => props.visit.patient_id, loadPlan, { immediate: true })

const planLine = computed(() => {
  const p = plan.value
  if (!p) return ''
  const at = props.visit.starts_at
  const n = visits.value.filter((v) => v.status !== 'cancelled' && v.status !== 'no_show' && v.starts_at >= p.started_at && v.starts_at <= at).length
  if (p.total_visits === null) return `${t('Plan', 'Plan')}: ${openEndedPlanLabel(n, p.started_at, t)}`
  const total = p.total_visits
  const left = Math.max(0, total - n)
  const booked = visits.value.filter((v) => v.status === 'booked' && v.starts_at > at).length
  const unbooked = Math.max(0, left - booked)
  const head = t(`Plan ${n} of ${total}`, `Plan ${n} de ${total}`)
  if (left === 0) return `${head} · ${t('the last one', 'la última')}`
  if (unbooked === 0) return head
  if (left === 1) return `${head} · ${t('the last one not booked', 'la última sin reservar')}`
  return `${head} · ${t(`${unbooked} not booked`, `${unbooked} sin reservar`)}`
})

const roomQueue = computed(() => (props.marksArrival && props.waiting.length >= 2 ? props.waiting : []))
const confirmNoShow = ref(false)
const noShowTitle = computed(() => {
  if (props.privacyMode) return t('Mark this visit as a no-show?', '¿Marcar que esta persona no ha venido?')
  const name = nameOf(props.visit)
  return t(`Mark ${name} as a no-show?`, `¿Marcar que ${name} no ha venido?`)
})
</script>

<template>
  <section class="flex gap-7 rounded-[14px] bg-surface-subtle px-6 py-6 sm:px-8 sm:py-7" :aria-label="t('Now', 'Ahora')" data-cy="myday-next-up">
    <div class="flex min-w-0 flex-1 flex-col gap-5">
      <div class="flex flex-col gap-2">
        <p class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted2" data-cy="myday-now-kicker">{{ kicker }}</p>
        <h2 class="break-words text-[26px] font-medium leading-tight tracking-[-.02em] text-ink-900 sm:text-[30px]" :class="{ 'blur-sm select-none': privacyMode }" data-cy="myday-now-name">{{ nameOf(visit) }}</h2>
        <p class="text-[14px] text-ink-600 tabular-nums">{{ meta }}</p>
      </div>
      <div v-if="redFlags || planLine || formsPending > 0" class="flex flex-col gap-2.5" :class="{ 'blur-sm select-none': privacyMode }">
        <p v-if="redFlags" class="flex items-start gap-3 text-[14px] leading-[1.45] text-ink-800" :title="flagTitle" data-cy="worklist-red-flags">
          <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M4 14V2.5M4 3h7.5l-1.5 2.75L11.5 8.5H4" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span class="min-w-0 break-words">{{ flagText }}</span>
        </p>
        <p v-if="planLine" class="flex items-start gap-3 text-[14px] leading-[1.45] text-ink-800" data-cy="myday-now-plan">
          <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.55M13 2.5V5h-2.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span class="tabular-nums">{{ planLine }}<template v-if="renewal"> · <span data-cy="worklist-renewal">{{ t('Review', 'Revisión') }}</span></template></span>
        </p>
        <p v-if="formsPending > 0" class="flex items-start gap-3 text-[14px] leading-[1.45] text-ink-800" :title="pendingFormsLabel(formsPending, t)" data-cy="worklist-forms">
          <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><rect x="3.5" y="3" width="9" height="11" rx="1.5" /><path d="M6 3V2h4v1M6 7h4M6 10h2.5" stroke-linecap="round" /></svg>
          <span>{{ pendingFormsLabel(formsPending, t) }}</span>
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="inline-flex h-11 items-center gap-2 rounded-[10px] bg-brand px-5 text-[14px] text-brand-on hover:bg-brand-hover"
          data-cy="myday-start-visit"
          @click="emit('start')"
        >
          {{ t('Start visit', 'Empezar visita') }}
          <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button
          type="button"
          class="inline-flex h-11 items-center rounded-[10px] px-3 text-[14px] text-ink-700 hover:bg-surface-subtle2"
          :class="{ 'animate-pulse': opening }"
          :aria-busy="opening || undefined"
          data-cy="practitioner-open-appointment"
          @click="emit('details')"
        >{{ t('Appointment details', 'Detalles de la cita') }}</button>
        <button
          v-if="canAct && !visit.checked_in_at"
          type="button"
          class="ml-auto inline-flex h-11 items-center rounded-[10px] px-3 text-[14px] text-ink-700 hover:bg-surface-subtle2"
          data-cy="myday-now-no-show"
          @click="confirmNoShow = true"
        >{{ t("Didn't come", 'No ha venido') }}</button>
      </div>
    </div>

    <div v-if="roomQueue.length" class="hidden w-[220px] shrink-0 flex-col gap-2.5 border-l border-line pl-6 sm:flex" data-cy="myday-in-room">
      <p class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted2">{{ t('In the room', 'En sala') }} · <span class="tabular-nums">{{ roomQueue.length }}</span></p>
      <ul class="flex flex-col">
        <li v-for="w in roomQueue" :key="w.id">
          <button
            type="button"
            class="flex w-full items-baseline gap-2.5 rounded-ctlSm py-1.5 text-left text-[13.5px] text-ink-900 hover:underline"
            :class="{ 'font-medium': w.id === visit.id }"
            @click="emit('open', w)"
          >
            <span class="w-9 shrink-0 text-[12px] font-normal tabular-nums text-ink-muted2">{{ w.checked_in_at ? hhmm(w.checked_in_at) : '' }}</span>
            <span class="min-w-0 truncate" :class="{ 'blur-sm select-none': privacyMode }">{{ shortNameOf(w) }}</span>
          </button>
        </li>
      </ul>
      <p class="text-[12px] leading-snug text-ink-muted2">{{ t('In order of arrival. When you finish with one, the next comes in.', 'Por orden de llegada. Al terminar con uno, pasa el siguiente.') }}</p>
    </div>

    <UiConfirmDialog
      v-if="confirmNoShow"
      :title="noShowTitle"
      :confirm-label="t(`Didn't come`, 'No ha venido')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @cancel="confirmNoShow = false"
      @confirm="confirmNoShow = false; emit('noShow')"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('The visit is recorded as missed («No-show»).', 'La cita queda como «No vino».') }}</p>
    </UiConfirmDialog>
  </section>
</template>
