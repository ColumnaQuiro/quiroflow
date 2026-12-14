<script setup lang="ts">
import { markerVisitNumbers, visitMarkerLabel, type CarePlanVisitMarker } from '~/utils/carePlanVisitMarkers'
import { openEndedPlanLabel, planVisitsToBook } from '~/utils/planRenewal'
import { nextPhaseLabel, readNextPhases } from '~/utils/carePlanPhases'

const props = withDefaults(defineProps<{ patientId: string; editable?: boolean }>(), { editable: true })

interface CarePlan {
  id: string
  name: string
  frequency_value: number
  frequency_unit: 'week' | 'month'
  visits_per_period?: number | null
  payment_kind?: string | null
  package_purchase_id?: string | null
  patient_membership_id?: string | null
  total_visits: number | null
  started_at: string
  visit_markers?: CarePlanVisitMarker[] | null
  next_phases?: unknown
  /** The day it was closed (they left it); null while open. */
  ended_at?: string | null
}

const supabase = useSupabaseClient()
const t = useT()
const clinicType = useClinicType()
const { formatLongDate } = useDates()
const { showToast } = useToast()

const loading = ref(true)
const plan = ref<CarePlan | null>(null)
const completedInPlan = ref(0)
const scheduledInPlan = ref(0)
const upcomingInPlan = ref(0)
const editOpen = ref(false)

// A plan with no end (total_visits null) has nothing remaining and no bar:
// it counts visits since it started, and says so when the next isn't booked.
const openEnded = computed(() => !!plan.value && plan.value.total_visits === null)
const remaining = computed(() => {
  if (!plan.value || plan.value.total_visits === null) return 0
  return Math.max(0, plan.value.total_visits - completedInPlan.value)
})
const progressPct = computed(() => {
  if (!plan.value || !plan.value.total_visits) return 0
  return Math.min(100, Math.round((completedInPlan.value / plan.value.total_visits) * 100))
})
const frequencyLabel = computed(() => (plan.value ? carePlanCadenceLabel(plan.value, t) : ''))
// "Revisión · visitas 12, 24, 36…" for each re-exam the plan marks.
const markerLines = computed(() =>
  (plan.value?.visit_markers ?? []).map((m) => {
    const nums = markerVisitNumbers(m).join(', ') + (m.every ? '…' : '')
    return `${visitMarkerLabel(m, t)} · ${m.every ? t(`visits ${nums}`, `visitas ${nums}`) : t(`visit ${nums}`, `visita ${nums}`)}`
  }),
)

// "Then: weekly · 4 visits" for each phase queued after this one; the first
// starts by itself when this one's last visit is marked done.
const nextPhaseLines = computed(() => readNextPhases(plan.value?.next_phases).map((p) => nextPhaseLabel(p, t)))

async function load() {
  loading.value = true
  const [{ data: appts }, { data: plans }] = await Promise.all([
    supabase.from('appointments').select('status, starts_at').eq('patient_id', props.patientId).is('deleted_at', null),
    supabase
      .from('care_plans')
      .select('id, name, frequency_value, frequency_unit, visits_per_period, total_visits, started_at, payment_kind, package_purchase_id, patient_membership_id, visit_markers, next_phases, ended_at')
      .eq('patient_id', props.patientId)
      .order('created_at', { ascending: false })
      .limit(1),
  ])

  plan.value = (plans as CarePlan[] | null)?.[0] ?? null

  if (plan.value) {
    const startedAt = plan.value.started_at
    const inPlan = (appts ?? []).filter((a) => a.starts_at >= startedAt)
    completedInPlan.value = inPlan.filter((a) => a.status === 'completed').length
    scheduledInPlan.value = inPlan.filter((a) => a.status === 'booked').length
    const now = new Date().toISOString()
    upcomingInPlan.value = inPlan.filter((a) => a.status === 'booked' && a.starts_at >= now).length
  } else {
    completedInPlan.value = 0
    scheduledInPlan.value = 0
    upcomingInPlan.value = 0
  }

  loading.value = false
}
onMounted(load)
watch(() => props.patientId, load)

// Visits the plan still needs that have no appointment yet -- what
// "Reservar las visitas del plan" books (the calendar panel's own count).
const ended = computed(() => !!plan.value?.ended_at)
const toBook = computed(() => (plan.value && !ended.value ? planVisitsToBook(plan.value, completedInPlan.value, scheduledInPlan.value) : 0))
// Just saved a plan: offer to book it, the step after creating one.
const justSaved = ref(false)

async function onPlanSaved() {
  editOpen.value = false
  await load()
  justSaved.value = true
}
// Closed by mistake, or they came back: the plan is open again, and asks for
// the next visit as before.
const reopening = ref(false)
async function reopen() {
  if (!plan.value) return
  reopening.value = true
  const { error } = await supabase.from('care_plans').update({ ended_at: null }).eq('id', plan.value.id)
  reopening.value = false
  if (error) showToast(t('The plan could not be reopened.', 'No se ha podido reabrir el plan.'), 'error')
  else await load()
}

function bookPlan() {
  navigateTo({ path: '/calendar', query: { patient: props.patientId, repeat: 'plan' } })
}
</script>

<template>
  <div class="rounded-card border border-line bg-surface p-4 shadow-card">
    <div v-if="loading" class="space-y-2">
      <UiSkeleton class="h-3.5 w-32 rounded-ctlSm" />
      <UiSkeleton class="h-3 w-40 rounded-ctlSm" />
      <UiSkeleton class="h-[6px] w-full rounded-full" />
    </div>
    <template v-else>
      <div class="flex items-center justify-between gap-2">
        <p class="truncate text-[13.5px] font-normal text-ink-700">{{ plan ? plan.name : (clinicType.types.value.includes('chiropractic') ? t('No care plan', 'Sin plan de cuidados') : t('No treatment plan', 'Sin plan de tratamiento')) }}</p>
        <button v-if="editable" type="button" class="shrink-0 text-[12px] font-normal text-brand-text hover:text-brand-hover" data-cy="care-plan-edit" @click="editOpen = true">
          {{ plan ? t('Edit', 'Editar') : t('+ Add plan', '+ Añadir plan') }}
        </button>
      </div>

      <template v-if="plan">
        <p v-if="openEnded" class="mt-0.5 text-[12px] text-ink-muted2 first-letter:uppercase" data-cy="care-plan-summary">
          {{ openEndedPlanLabel(completedInPlan, plan.started_at, t) }} &middot; {{ frequencyLabel }}
        </p>
        <template v-else>
          <p class="mt-0.5 text-[12px] text-ink-muted2" data-cy="care-plan-summary">
            {{ t(`${completedInPlan} of ${plan.total_visits} visits`, `${completedInPlan} de ${plan.total_visits} visitas`) }} &middot; {{ frequencyLabel }}
          </p>

          <div class="mt-2.5 h-[6px] w-full overflow-hidden rounded-full bg-line-faint">
            <div class="h-full rounded-full bg-brand" :style="{ width: `${progressPct}%` }" />
          </div>

          <p class="mt-2 text-[12px] text-ink-muted2">
            <span class="font-normal text-ink-600">{{ t(`${completedInPlan} completed`, `${completedInPlan} completadas`) }}</span> / {{ t(`${remaining} remaining`, `${remaining} restantes`) }}
          </p>
        </template>
        <p v-if="ended && plan.ended_at" class="mt-2 flex items-center gap-2 text-[12px] text-ink-muted2" data-cy="care-plan-ended">
          <span class="flex-1">{{ t(`Closed on ${formatLongDate(plan.ended_at)}`, `Cerrado el ${formatLongDate(plan.ended_at)}`) }}</span>
          <button v-if="editable" type="button" class="shrink-0 text-[12px] font-normal text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-700 disabled:opacity-50" :disabled="reopening" data-cy="care-plan-reopen" @click="reopen">{{ t('Reopen', 'Reabrir') }}</button>
        </p>
        <p v-if="openEnded && !ended && upcomingInPlan === 0" class="mt-2 rounded-ctl bg-warning-bg px-2.5 py-1.5 text-[12px] font-normal text-warning-text" data-cy="care-plan-no-next">
          {{ t('No next visit booked.', 'No tiene la próxima visita reservada.') }}
        </p>
        <p v-for="(line, i) in markerLines" :key="i" class="mt-1 flex items-center gap-1.5 text-[12px] text-ink-muted2" data-cy="care-plan-marker">
          <CalendarVisitMarkerIcon class="text-brand-text" />{{ line }}
        </p>
        <p v-for="(line, i) in nextPhaseLines" :key="`next-${i}`" class="mt-1 text-[12px] text-ink-muted2" data-cy="care-plan-next-phase">
          <span class="font-normal text-ink-600">{{ i === 0 ? t('Then', 'Después') : t('And then', 'Y luego') }}:</span> {{ line }}
        </p>
        <PatientsPlanPayment :plan="plan" :visits-left="remaining" />
      </template>
      <p v-else class="mt-1 text-[12.5px] text-ink-faint">{{ t('No plan set up for this patient yet.', 'Aún no se ha configurado un plan para este paciente.') }}</p>

      <div v-if="plan && editable && toBook > 0" class="mt-2.5 rounded-ctl px-3 py-2" :class="justSaved ? 'bg-brand-tint' : 'bg-surface-subtle'" data-cy="care-plan-book">
        <p v-if="justSaved" class="text-[12.5px] font-normal text-ink-900">{{ t('Plan saved. Book its visits now?', 'Plan guardado. ¿Reservas ya sus visitas?') }}</p>
        <button type="button" class="inline-flex items-center gap-0.5 text-[12.5px] font-normal text-brand-text outline-none hover:underline focus-visible:shadow-focus" data-cy="care-plan-book-open" @click="bookPlan">
          <template v-if="openEnded">{{ toBook === 1 ? t('Book the next visit', 'Reservar la próxima visita') : t(`Book the next ${toBook} visits`, `Reservar las próximas ${toBook} visitas`) }}</template>
          <template v-else>{{ toBook === 1 ? t('Book the 1 visit left', 'Reservar la visita que falta') : t(`Book the ${toBook} visits left`, `Reservar las ${toBook} visitas que faltan`) }}</template>
          <UiChevron dir="right" class="!h-3.5 !w-3.5" />
        </button>
      </div>
    </template>

    <PatientsEditCarePlanModal v-if="editOpen" :patient-id="patientId" :plan="plan" @close="editOpen = false" @saved="onPlanSaved" />
  </div>
</template>
