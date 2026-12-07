<script setup lang="ts">
import type { CareStop } from '~/composables/useCareStopReasons'

// "Stopped coming" on a patient's record: the reason they gave, if one has
// been recorded since their last visit (current_care_stops), who recorded it
// and when. Recorded, changed and cleared here as from Recalls; once the
// patient attends again it is history, counted in Reports > Retention and no
// longer shown.
//
// Not offered at all to a patient with a visit booked and nothing recorded:
// "Stopped coming -- Record reason" sat on the record of someone coming next
// week. A reason already recorded still shows, booked or not: it is a fact
// somebody wrote down, and a booking does not unsay it.
//
// `preloaded`: on the Overview the current stop, the clinic's reasons and the
// name of whoever recorded it arrive with the tab's one request
// (patient_overview), where they were three. Left out, the card reads them
// itself, as it does again after a reason is saved.
const props = defineProps<{
  patient: { id: string; first_name: string; last_name?: string | null }
  booked?: boolean
  preloaded?: { current: CareStop | null; reasons: { id: string; name: string }[]; recordedBy: string | null } | null
}>()

const supabase = useSupabaseClient()
const t = useT()
const { can } = usePermission()
const { reasons, load: loadReasons, nameOf, fetchCurrent } = useCareStopReasons()

const current = ref<CareStop | null>(null)
const recordedBy = ref<string | null>(null)
const loading = ref(true)
const editing = ref(false)
const canRecord = computed(() => can('recalls_access') || can('patients_edit'))

async function load() {
  const [stops] = await Promise.all([fetchCurrent([props.patient.id]), loadReasons()])
  current.value = stops[props.patient.id] ?? null
  recordedBy.value = null
  if (current.value?.recorded_by) {
    const { data } = await supabase.from('team_members').select('full_name').eq('id', current.value.recorded_by).maybeSingle()
    recordedBy.value = data?.full_name ?? null
  }
  loading.value = false
}
watch(
  () => props.preloaded,
  (given, was) => {
    if (given) {
      current.value = given.current
      reasons.value = given.reasons
      recordedBy.value = given.recordedBy
      loading.value = false
    } else if (given === undefined && was !== undefined) {
      load()
    }
  },
  { immediate: true },
)
onMounted(() => {
  if (props.preloaded === undefined) load()
})
watch(() => props.patient.id, () => {
  if (props.preloaded === undefined) load()
})

function onSaved() {
  editing.value = false
  load()
}
const when = (iso: string) => new Date(iso).toLocaleDateString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'short', year: 'numeric' })
const name = computed(() => `${props.patient.first_name} ${props.patient.last_name ?? ''}`.trim())
</script>

<template>
  <section v-if="loading ? !booked : current || !booked" aria-labelledby="ov-care-stop" class="border-t border-line pt-5 first:border-t-0 first:pt-0" data-cy="patient-care-stop">
    <div class="flex items-center justify-between gap-2">
      <h2 id="ov-care-stop" class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Stopped coming', 'Baja') }}</h2>
      <button v-if="canRecord && !loading" type="button" class="text-[12.5px] font-normal text-brand-text outline-none hover:underline focus-visible:shadow-focus" data-cy="care-stop-edit" @click="editing = true">
        {{ current ? t('Change', 'Cambiar') : t('Record reason', 'Registrar motivo') }}
      </button>
    </div>
    <UiSkeleton v-if="loading" class="mt-3 h-4 w-40 rounded-ctlSm" />
    <div v-else-if="current" class="mt-2.5" data-cy="care-stop-current">
      <p class="text-[14px] font-normal text-ink-900" data-cy="care-stop-reason-name">{{ nameOf(current.reason_id) }}</p>
      <p v-if="current.note" class="mt-0.5 whitespace-pre-line text-[13px] text-ink-700">{{ current.note }}</p>
      <p class="mt-1 text-[12px] text-ink-muted">{{ [when(current.recorded_at), recordedBy].filter(Boolean).join(' · ') }}</p>
    </div>
    <p v-else class="mt-2.5 text-[13px] text-ink-faint">{{ t('No reason recorded since their last visit.', 'Sin motivo registrado desde su última visita.') }}</p>

    <PatientsCareStopDialog v-if="editing" :patient-id="patient.id" :patient-name="name" :reasons="reasons" :current="current" @close="editing = false" @saved="onSaved" />
  </section>
</template>
