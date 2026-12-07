<script setup lang="ts">
import { markerForVisit, visitMarkerLabel, type CarePlanVisitMarker } from '../../utils/carePlanVisitMarkers'
import { carePlanCadenceLabel } from '../../utils/carePlanCadence'
import { patientAge } from '../../utils/patientAge'
import { pregnancyProgress, pregnancyWeeksLabel } from '../../utils/pregnancy'
import { clinicDateOf, DEFAULT_CLINIC_TIMEZONE } from '../../utils/clinicClock'
import { openEndedPlanLabel } from '../../utils/planRenewal'

// The patient beside the open visit on Mi Día (6 Dec 2026 redesign, canvas
// V3-C1): what a practitioner must not miss while treating, kept in view
// instead of under the note. No cards: hairline sections with small labels.
//
// Order is by what goes wrong if it is missed: the red flags (the one red
// thing on the screen, never folded), the yellow flag and a pregnancy, then
// why they come, the appointment's note, the patient's own note, their type,
// where they are in the plan and what of it is booked, and their tags. No
// money, no visit count, no pain: those belong to the checkout and the
// record. Everything is read from the record; nothing here is a copy.
//
//   rail -- the 280px column beside the note, from lg.
//   bar  -- below lg, pinned over the note: who, the flags always, the rest
//           one tap away.
const props = withDefaults(
  defineProps<{
    patientId: string
    appointmentId: string
    startsAt: string
    /** Watched so the figures follow a visit being signed. */
    status?: string
    /** "Ajuste · Sala 2": the visit's type and room. */
    visitMeta?: string
    /** The appointment's own note (appointments.note). */
    appointmentNote?: string | null
    variant?: 'rail' | 'bar'
  }>(),
  { status: '', visitMeta: '', appointmentNote: null, variant: 'rail' },
)

const supabase = useSupabaseClient()
const t = useT()
const { can } = usePermission()
const { formatWeekdayDate } = useDates()
const canEdit = computed(() => can('patients_edit'))

interface PatientRow {
  first_name: string
  last_name: string | null
  date_of_birth: string | null
  photo_storage_path: string | null
  chief_complaint: string | null
  diagnosis: string | null
  red_flags: string | null
  yellow_flags: string | null
  sticky_note: string | null
  tags: string[]
  pregnancy_due_date: string | null
}
interface Plan {
  name: string
  total_visits: number | null
  started_at: string
  frequency_value: number
  frequency_unit: 'week' | 'month'
  visits_per_period?: number | null
  visit_markers?: CarePlanVisitMarker[] | null
}
interface Visit { id: string; starts_at: string; status: string }

const loading = ref(true)
const patient = ref<PatientRow | null>(null)
const plan = ref<Plan | null>(null)
const visits = ref<Visit[]>([])
const markerTypeNames = ref<Record<string, string>>({})

// Three reads that need nothing from each other: the record, its latest
// plan, and every visit the patient has had or has booked. The figures below
// are all counted from those, rather than one query each.
async function load() {
  const [{ data: p }, { data: plans }, { data: appts }] = await Promise.all([
    supabase
      .from('patients')
      .select('first_name, last_name, date_of_birth, photo_storage_path, chief_complaint, diagnosis, red_flags, yellow_flags, sticky_note, tags, pregnancy_due_date')
      .eq('id', props.patientId)
      .maybeSingle(),
    supabase
      .from('care_plans')
      .select('name, total_visits, started_at, frequency_value, frequency_unit, visits_per_period, visit_markers')
      .eq('patient_id', props.patientId)
      .order('created_at', { ascending: false })
      .limit(1),
    supabase.from('appointments').select('id, starts_at, status').eq('patient_id', props.patientId).is('deleted_at', null).order('starts_at'),
  ])
  patient.value = (p as PatientRow | null) ?? null
  plan.value = (plans as Plan[] | null)?.[0] ?? null
  visits.value = (appts as Visit[] | null) ?? []
  loading.value = false
  const typeIds = [...new Set((plan.value?.visit_markers ?? []).map((m) => m.appointment_type_id).filter((id): id is string => !!id))]
  if (typeIds.length) {
    const { data: types } = await supabase.from('appointment_types').select('id, name').in('id', typeIds)
    markerTypeNames.value = Object.fromEntries(((types as { id: string; name: string }[] | null) ?? []).map((x) => [x.id, x.name]))
  }
}
watch(() => [props.patientId, props.status], load, { immediate: true })

const fullName = computed(() => `${patient.value?.first_name ?? ''} ${patient.value?.last_name ?? ''}`.trim())
const initials = computed(() => ((patient.value?.first_name?.[0] ?? '') + (patient.value?.last_name?.[0] ?? '')).toUpperCase() || '?')
const photoUrl = computed(() => (patient.value?.photo_storage_path ? supabase.storage.from('patient-photos').getPublicUrl(patient.value.photo_storage_path).data.publicUrl : null))
const meta = computed(() => {
  const age = patientAge(patient.value?.date_of_birth)
  return [age !== null ? t(`${age} years`, `${age} años`) : '', props.visitMeta].filter(Boolean).join(' · ')
})

// --- Alerts -----------------------------------------------------------------
const redFlags = computed(() => patient.value?.red_flags?.trim() || '')
const yellowFlags = computed(() => patient.value?.yellow_flags?.trim() || '')
const complaint = computed(() => patient.value?.chief_complaint?.trim() || '')
const diagnosis = computed(() => patient.value?.diagnosis?.trim() || '')
const reason = computed(() => [complaint.value, diagnosis.value ? `${t('Diagnosis', 'Diagnóstico')}: ${diagnosis.value}` : ''].filter(Boolean).join('\n'))
const stickyNote = computed(() => patient.value?.sticky_note?.trim() || '')
const apptNote = computed(() => props.appointmentNote?.trim() || '')
const today = clinicDateOf(new Date(), DEFAULT_CLINIC_TIMEZONE)
// Pregnant now, or delivered in the last two weeks: a contraindication to
// some techniques either way, which is why it sits with the flags.
const pregnancy = computed(() => {
  const due = patient.value?.pregnancy_due_date
  if (!due) return null
  const p = pregnancyProgress(due, today)
  return p.daysToDue >= -14 ? p : null
})

// --- Plan --------------------------------------------------------------------
const attended = (v: Visit) => v.status !== 'cancelled' && v.status !== 'no_show'
const completedCount = computed(() => visits.value.filter((v) => v.status === 'completed').length)
const ahead = computed(() => visits.value.filter((v) => v.status === 'booked' && v.starts_at > props.startsAt))
const isToday = computed(() => clinicDateOf(new Date(props.startsAt), DEFAULT_CLINIC_TIMEZONE) === today)

// The visit's place in the plan, counted the way the plan's markers are
// (care_plan_marked_visits): every visit since it started that was not
// cancelled or missed, this one included.
const planVisit = computed(() => (plan.value ? visits.value.filter((v) => attended(v) && v.starts_at >= plan.value!.started_at && v.starts_at <= props.startsAt).length : 0))
const openEnded = computed(() => !!plan.value && plan.value.total_visits === null)
const planLeft = computed(() => (!plan.value?.total_visits ? 0 : Math.max(0, plan.value.total_visits - planVisit.value)))
// One segment a visit; past forty they would be hairlines, so one bar instead.
const segments = computed(() => (plan.value?.total_visits && plan.value.total_visits <= 40 ? Array.from({ length: plan.value.total_visits }, (_, i) => i + 1) : null))
const planPct = computed(() => (plan.value?.total_visits ? Math.min(100, Math.round((planVisit.value / plan.value.total_visits) * 100)) : 0))
const leftLine = computed(() => {
  const left = planLeft.value
  if (!left) return t('No visits left in the plan', 'No quedan visitas del plan')
  const n = left === 1 ? t('1 visit left', 'Queda 1 visita') : t(`${left} visits left`, `Quedan ${left} visitas`)
  const booked = Math.min(left, ahead.value.length)
  const state = booked === 0 ? t('not booked', 'sin reservar') : booked >= left ? t('all booked', 'todas reservadas') : t(`${booked} booked`, `${booked} reservadas`)
  return `${n} · ${state}`
})

function markerName(m: CarePlanVisitMarker) {
  return visitMarkerLabel({ label: m.label, expected_type_name: m.appointment_type_id ? markerTypeNames.value[m.appointment_type_id] : null }, t)
}
const todayMarker = computed(() => (plan.value ? markerForVisit(plan.value.visit_markers, planVisit.value) : null))
// The next marked visit after this one: its number, and the booked visit that
// will be it, if enough are booked.
const nextMarker = computed(() => {
  if (!plan.value) return null
  let best: { n: number; marker: CarePlanVisitMarker } | null = null
  for (const m of plan.value.visit_markers ?? []) {
    let n = m.at
    if (n <= planVisit.value) {
      if (!m.every) continue
      n = m.at + Math.ceil((planVisit.value + 1 - m.at) / m.every) * m.every
    }
    if (!best || n < best.n) best = { n, marker: m }
  }
  if (!best) return null
  return { ...best, booked: ahead.value[best.n - planVisit.value - 1] ?? null }
})
const markerLine = computed(() => {
  if (todayMarker.value) return t(`${markerName(todayMarker.value)} today`, `${markerName(todayMarker.value)} hoy`)
  const m = nextMarker.value
  if (!m) return ''
  const when = m.booked ? formatWeekdayDate(m.booked.starts_at) : t('not booked', 'sin reservar')
  return t(`${markerName(m.marker)} at visit ${m.n} · ${when}`, `${markerName(m.marker)} en la visita ${m.n} · ${when}`)
})
const nextVisitLine = computed(() => (ahead.value[0] ? t(`Next: ${formatWeekdayDate(ahead.value[0].starts_at)}`, `Próxima: ${formatWeekdayDate(ahead.value[0].starts_at)}`) : t('Next: not booked', 'Próxima: sin reservar')))

// --- Editing, in place -------------------------------------------------------
const editingFlags = ref(false)
const editingNote = ref(false)
async function afterEdit() {
  editingFlags.value = false
  editingNote.value = false
  await load()
}

// Tags: plain chips, "+ Etiqueta" to add one, × to take one off.
const addingTag = ref(false)
const newTag = ref('')
const tagError = ref(false)
async function saveTags(next: string[]) {
  tagError.value = false
  const { data, error } = await supabase.from('patients').update({ tags: next }).eq('id', props.patientId).select('tags')
  if (error || !data?.length) {
    tagError.value = true
    return
  }
  if (patient.value) patient.value.tags = next
}
async function addTag() {
  const tag = newTag.value.trim()
  newTag.value = ''
  addingTag.value = false
  if (!tag || !patient.value || patient.value.tags.includes(tag)) return
  await saveTags([...patient.value.tags, tag])
}
function removeTag(tag: string) {
  if (patient.value) void saveTags(patient.value.tags.filter((x) => x !== tag))
}

// Below lg the bar shows who and the flags; the rest opens on demand.
const expanded = ref(false)
const showRest = computed(() => props.variant === 'rail' || expanded.value)
</script>

<template>
  <div class="text-ink-700" :data-variant="variant" data-cy="patient-rail">
    <div v-if="loading" class="space-y-3" :class="variant === 'bar' ? 'p-3' : 'px-6 py-7'" aria-busy="true">
      <div class="flex items-center gap-3"><UiSkeleton class="h-11 w-11 rounded-full" /><div class="flex-1 space-y-1.5"><UiSkeleton class="h-4 w-36 rounded-ctlSm" /><UiSkeleton class="h-3 w-24 rounded-ctlSm" /></div></div>
      <UiSkeleton v-if="variant === 'rail'" class="h-20 w-full rounded-ctl" />
    </div>

    <div v-else-if="patient" class="flex flex-col" :class="variant === 'bar' ? 'gap-3 px-4 py-3' : 'gap-[22px] px-6 py-7'">
      <!-- Who -->
      <div class="flex items-center gap-3.5">
        <span class="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-subtle text-[14px] text-ink-700">
          <img v-if="photoUrl" :src="photoUrl" alt="" class="h-full w-full object-cover" />
          <template v-else>{{ initials }}</template>
        </span>
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <h2 class="break-words text-[16px] font-semibold leading-tight tracking-[-.01em] text-ink-900" data-cy="rail-name">{{ fullName }}</h2>
          <p v-if="meta" class="truncate text-[13px] text-ink-muted2 tabular-nums">{{ meta }}</p>
        </div>
        <button
          v-if="variant === 'bar'"
          type="button"
          class="shrink-0 rounded-ctl px-2.5 py-1.5 text-[12.5px] text-ink-700 hover:bg-surface-subtle touch:py-2.5"
          :aria-expanded="expanded"
          data-cy="rail-bar-toggle"
          @click="expanded = !expanded"
        >{{ expanded ? t('Hide', 'Ocultar') : t('All', 'Ver todo') }}</button>
        <!-- The staff app's patient sheet puts "Ver ficha" and its close here. -->
        <slot name="actions" />
      </div>

      <!-- The red flags: the only red on the screen, never folded. -->
      <PatientsFlagsPanel v-if="editingFlags" :patient-id="patientId" start-editing @done="afterEdit" />
      <template v-else>
        <section v-if="redFlags" class="flex flex-col gap-2 rounded-[10px] border border-danger-border bg-danger-bg px-3.5 py-3" :aria-label="t('Red flags', 'Alertas rojas')" data-cy="rail-alerts" data-tone="danger">
          <div class="flex items-center">
            <p class="text-[11px] font-semibold uppercase tracking-[.08em] text-danger-text">{{ t('Red flag', 'Alerta roja') }}</p>
            <button
              v-if="canEdit"
              type="button"
              class="-my-1 ml-auto flex h-7 w-7 items-center justify-center rounded-ctlSm text-danger-text hover:bg-danger-bg2"
              :title="t('Edit the flags', 'Editar las alertas')"
              :aria-label="t('Edit the flags', 'Editar las alertas')"
              data-cy="rail-alerts-edit"
              @click="editingFlags = true"
            >
              <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M10.5 2.5l3 3-8 8H2.5v-3z" stroke-linejoin="round" /></svg>
            </button>
          </div>
          <p class="flex items-start gap-2.5 text-[13.5px] font-medium leading-[1.45] text-danger-text" data-cy="rail-red-flags">
            <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M4 14V2.5M4 3h7.5l-1.5 2.75L11.5 8.5H4" stroke-linecap="round" stroke-linejoin="round" /></svg>
            <span class="min-w-0 whitespace-pre-wrap break-words">{{ redFlags }}</span>
          </p>
        </section>
        <p v-if="yellowFlags" class="flex items-start gap-2.5 text-[13.5px] leading-[1.45] text-ink-700" :class="redFlags && variant === 'rail' ? '-mt-2.5' : ''" data-cy="rail-yellow-flags">
          <svg class="mt-0.5 h-4 w-4 shrink-0 text-ink-muted2" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 7.2v3.8M8 5v.2" stroke-linecap="round" /></svg>
          <span class="min-w-0 whitespace-pre-wrap break-words"><span class="text-ink-muted2">{{ t('Yellow flag:', 'Alerta amarilla:') }}</span> {{ yellowFlags }}</span>
        </p>
        <p v-if="pregnancy" class="flex items-start gap-2.5 text-[13.5px] leading-[1.45] text-ink-700" data-cy="rail-pregnancy">
          <svg class="mt-0.5 h-4 w-4 shrink-0 text-ink-muted2" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 7.2v3.8M8 5v.2" stroke-linecap="round" /></svg>
          <span>{{ pregnancy.daysToDue >= 0 ? `${t('Pregnant', 'Embarazada')} · ${pregnancyWeeksLabel(pregnancy, t)}` : t('Recently gave birth', 'Parto reciente') }}</span>
        </p>
        <button
          v-if="canEdit && !redFlags && showRest"
          type="button"
          class="-mt-2 self-start text-[12px] text-ink-muted2 underline decoration-line-control underline-offset-[3px] hover:text-ink-900"
          data-cy="rail-alerts-edit"
          @click="editingFlags = true"
        >{{ t('+ Flag', '+ Alerta') }}</button>
      </template>

      <template v-if="showRest">
        <PractitionerRailNote v-if="reason" :label="t('Reason for visit', 'Motivo')" :text="reason" storage-key="myday.rail.reason" cy="rail-complaint" />
        <PractitionerRailNote v-if="apptNote" :label="t('Appointment note', 'Nota de la cita')" :text="apptNote" storage-key="myday.rail.apptNote" reopen-on-change cy="rail-appointment-note" />

        <PatientsStickyNotePanel v-if="editingNote" :patient-id="patientId" start-editing @done="afterEdit" />
        <PractitionerRailNote v-else-if="stickyNote" :label="t('Patient note', 'Nota del paciente')" :text="stickyNote" storage-key="myday.rail.stickyNote" cy="rail-sticky-note">
          <template #action>
            <button v-if="canEdit" type="button" class="ml-auto text-[12px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" :aria-label="t('Edit the patient note', 'Editar la nota del paciente')" data-cy="rail-sticky-note-edit" @click="editingNote = true">{{ t('Edit', 'Editar') }}</button>
          </template>
        </PractitionerRailNote>
        <button v-else-if="canEdit" type="button" class="self-start text-[12px] text-ink-muted2 underline decoration-line-control underline-offset-[3px] hover:text-ink-900" data-cy="rail-sticky-note-add" @click="editingNote = true">{{ t('+ Patient note', '+ Nota del paciente') }}</button>

        <PractitionerPatientTypesLine :patient-id="patientId" :can-edit="canEdit" />

        <!-- Where they are in the plan, and what of it is booked. -->
        <section class="flex flex-col gap-2 border-t border-line pt-[18px]" :aria-label="t('Care plan', 'Plan de cuidado')" data-cy="rail-plan">
          <h3 class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted2">{{ t('Plan', 'Plan') }}</h3>
          <template v-if="plan">
            <p class="text-[13.5px] text-ink-900">
              <template v-if="openEnded"><span class="first-letter:uppercase" data-cy="rail-plan-position">{{ openEndedPlanLabel(planVisit, plan.started_at, t) }}</span></template>
              <template v-else>
                {{ isToday ? t('Today is visit', 'Hoy es la visita') : t('Visit', 'Visita') }}
                <span data-cy="rail-plan-position"><span class="font-semibold tabular-nums">{{ planVisit }}</span> {{ t('of', 'de') }} <span class="tabular-nums">{{ plan.total_visits }}</span></span>
              </template>
              <span class="text-ink-muted2"> · {{ plan.name }}, {{ carePlanCadenceLabel(plan, t) }}</span>
            </p>
            <div v-if="segments" class="flex gap-[3px]" aria-hidden="true">
              <span v-for="i in segments" :key="i" class="h-1 flex-1 rounded-[2px]" :class="i < planVisit ? 'bg-ink-900' : i === planVisit ? 'bg-brand' : 'bg-line-control'" />
            </div>
            <div v-else-if="!openEnded" class="relative h-1 rounded-[2px] bg-line-control" aria-hidden="true">
              <div class="absolute inset-y-0 left-0 rounded-[2px] bg-ink-900" :style="{ width: `${planPct}%` }" />
            </div>
            <p class="text-[12.5px] text-ink-700" data-cy="rail-plan-left">{{ openEnded ? nextVisitLine : leftLine }}</p>
            <p v-if="markerLine" class="text-[12.5px] text-ink-700" data-cy="rail-reexam">{{ markerLine }}</p>
          </template>
          <p v-else class="text-[13.5px] text-ink-muted2" data-cy="rail-no-plan">{{ t(`No plan · ${completedCount} visits in all`, `Sin plan · ${completedCount} visitas en total`) }}</p>
        </section>

        <!-- Tags -->
        <section class="flex flex-col gap-2 border-t border-line pt-[18px]" data-cy="rail-tags">
          <h3 class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted2">{{ t('Tags', 'Etiquetas') }}</h3>
          <div class="flex flex-wrap items-center gap-1.5">
            <span v-for="tag in patient.tags" :key="tag" class="group inline-flex items-center gap-1 rounded-pill bg-surface-subtle py-[3px] pl-2.5 text-[12px] text-ink-700" :class="canEdit ? 'pr-1' : 'pr-2.5'" data-cy="rail-tag">
              {{ tag }}
              <button
                v-if="canEdit"
                type="button"
                class="flex h-4 w-4 items-center justify-center rounded-full text-ink-muted2 hover:bg-surface-subtle2 hover:text-ink-900"
                :title="t(`Remove the tag ${tag}`, `Quitar la etiqueta ${tag}`)"
                :aria-label="t(`Remove the tag ${tag}`, `Quitar la etiqueta ${tag}`)"
                @click="removeTag(tag)"
              >
                <svg class="h-2.5 w-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke-linecap="round" /></svg>
              </button>
            </span>
            <input
              v-if="addingTag"
              v-model="newTag"
              class="h-7 w-32 rounded-ctl border border-line-control bg-surface px-2 text-[12px] text-ink-900 focus:border-brand focus:outline-none"
              :aria-label="t('New tag', 'Etiqueta nueva')"
              data-cy="rail-tag-input"
              autofocus
              @keydown.enter.prevent="addTag"
              @keydown.esc.stop="addingTag = false"
              @blur="addTag"
            />
            <button v-else-if="canEdit" type="button" class="text-[12px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" data-cy="rail-tag-add" @click="addingTag = true">{{ t('+ Tag', '+ Etiqueta') }}</button>
            <span v-else-if="!patient.tags.length" class="text-[13px] text-ink-muted2">{{ t('None', 'Ninguna') }}</span>
          </div>
          <p v-if="tagError" role="alert" class="text-[12px] text-ink-900">{{ t("The tags couldn't be saved. Try again.", 'No se han podido guardar las etiquetas. Inténtalo de nuevo.') }}</p>
        </section>
      </template>
    </div>
  </div>
</template>
