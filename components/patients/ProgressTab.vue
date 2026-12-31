<script setup lang="ts">
import { listingSummary, sideLettersFor, type Listings } from '../../utils/spinalListings'
import { readVisitPain } from '../../utils/visitPain'
import type { Figure } from '../posture/Figures.vue'

// Valoraciones: four ways of measuring the patient, one text tab each -- Dolor,
// Postura, Sentadilla, Movilidad -- for the modules the clinic has on.
//
// Postura stays mounted, hidden, behind the other tabs: "Informe de revisión"
// on Dolor prints its figures and its curve too (`data-pdf-offstage`, laid out
// off screen while the file is made: ProgressReportButton.vue).
//
// Dolor: the patient's pain 0-10 visit by visit (visit_pain_scores, the
// practitioner's score over the patient's own when there are both), as a
// curve and a table beside what was adjusted (visit_listings), with where
// they started, where they are and the care plan they are on. "Informe de
// revisión" turns the same page into the PDF handed over at the re-exam
// (utils/reportPdf: the figures and the table as text, the curve as an image).
// Read with "See progress" (progress_access) or "See visit notes", which
// includes it; everything that writes stays under the visit notes keys.
//
// Also the staff app's Progreso tab (mobile/pages/patients/[id].vue), which
// passes `can`. So nothing here may reach what only the web has: its account
// store (the app does not even import it), or utils/reportPdf, whose
// html-to-image and pdf-lib are not in the app's dependencies -- Xcode Cloud
// installs mobile/ alone, and a dynamic import of it failed every cloud
// build (348, 349) while building fine here, where the root node_modules is
// one directory up. The PDF button is therefore the web's own component,
// handed in through the `report` slot (ProgressReportButton.vue). Imports
// are relative for the same reason (in mobile/, `~` is mobile/).
const props = defineProps<{ patientId: string; patient: { first_name: string | null; last_name: string | null; clinic_id: string | null }; can?: (permission: string) => boolean }>()

const t = useT()
const supabase = useSupabaseClient()
// Modules the clinic switched off (Settings › Clinic type) are left out:
// pain on arrival, the listing column, posture, range of motion. useClinicType reads the
// staff app's shim of the store there, not the web's store.
const { on: moduleOn } = useClinicType()
const painOn = computed(() => moduleOn('pain'))
const listingsOn = computed(() => moduleOn('listings'))

interface Row { id: string; startsAt: string; type: string | null; practitioner: string | null; score: number | null; byPatient: boolean; listing: string }
const rows = ref<Row[]>([])
const plan = ref<{ name: string; total: number | null; done: number } | null>(null)
const loading = ref(true)
type Tab = 'pain' | 'posture' | 'squat' | 'rom'
const tabs = computed(() => [
  ...(painOn.value ? [{ value: 'pain' as Tab, label: t('Pain', 'Dolor'), cy: 'progress-mode-pain' }] : []),
  ...(moduleOn('posture') ? [{ value: 'posture' as Tab, label: t('Posture', 'Postura'), cy: 'posture-mode-posture' }, { value: 'squat' as Tab, label: t('Squat', 'Sentadilla'), cy: 'posture-mode-squat' }] : []),
  ...(moduleOn('rom') ? [{ value: 'rom' as Tab, label: t('Range of motion', 'Movilidad'), cy: 'posture-mode-rom' }] : []),
])
// The tab last open on this patient, so coming back from taking an assessment
// lands on it (Section.vue and Squat.vue set it too, for My Day's panel).
const lastTab = useState<{ patientId: string; tab: string } | null>('progress-last-tab', () => null)
const picked = ref<Tab | null>(lastTab.value?.patientId === props.patientId ? (lastTab.value.tab as Tab) : null)
const tab = computed<Tab | null>({
  get: () => (tabs.value.some((x) => x.value === picked.value) ? picked.value : (tabs.value[0]?.value ?? null)),
  set: (v) => {
    picked.value = v
    lastTab.value = v ? { patientId: props.patientId, tab: v } : null
  },
})
const actions = ref<HTMLElement | null>(null)
const root = ref<HTMLElement | null>(null)

async function load() {
  loading.value = true
  const { data: appts } = await supabase
    .from('appointments')
    .select('id, starts_at, appointment_types(name), team_members(full_name)')
    .eq('patient_id', props.patientId)
    .is('deleted_at', null)
    .neq('status', 'cancelled')
    .order('starts_at')
  const list = (appts as unknown as { id: string; starts_at: string; appointment_types: { name: string } | null; team_members: { full_name: string } | null }[] | null) ?? []
  const listed = new Map<string, Listings>()
  const ids = list.map((a) => a.id)
  const readListings = async () => {
    for (let i = 0; i < ids.length; i += 200) {
      const { data: l } = await supabase.from('visit_listings').select('appointment_id, listings').in('appointment_id', ids.slice(i, i + 200))
      for (const r of (l as { appointment_id: string; listings: Listings }[] | null) ?? []) listed.set(r.appointment_id, r.listings)
    }
  }
  const [pain] = await Promise.all([readVisitPain(supabase, ids), readListings()])
  const letters = sideLettersFor(t)
  rows.value = list.map((a) => {
    const s = pain.get(a.id)
    return { id: a.id, startsAt: a.starts_at, type: a.appointment_types?.name ?? null, practitioner: a.team_members?.full_name ?? null, score: s?.score ?? null, byPatient: !!s?.byPatient, listing: listingSummary(listed.get(a.id), (x) => x, letters) }
  })

  const { data: cp } = await supabase.from('care_plans').select('name, total_visits, started_at').eq('patient_id', props.patientId).order('started_at', { ascending: false }).limit(1).maybeSingle()
  const c = cp as { name: string; total_visits: number | null; started_at: string } | null
  const now = new Date().toISOString()
  plan.value = c ? { name: c.name, total: c.total_visits, done: list.filter((a) => a.starts_at >= c.started_at && a.starts_at <= now).length } : null
  loading.value = false
}
watch(() => props.patientId, load, { immediate: true })

const scored = computed(() => rows.value.filter((r) => r.score !== null))
const first = computed(() => scored.value[0]?.score ?? null)
const latest = computed(() => scored.value[scored.value.length - 1]?.score ?? null)
const change = computed(() => (first.value !== null && latest.value !== null && scored.value.length > 1 ? latest.value - first.value : null))
const day = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', year: 'numeric' })

const shortDay = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' })

const figures = computed<Figure[]>(() => {
  const list = scored.value
  if (!list.length) return []
  const n = list.length
  return [
    { key: 'now', label: t('Pain now', 'Dolor ahora'), value: String(latest.value), unit: '/10', note: shortDay(list[n - 1]!.startsAt), pdfNote: day(list[n - 1]!.startsAt), valueCy: 'progress-latest' },
    { key: 'start', label: t('When they started', 'Al empezar'), value: String(first.value), unit: '/10', note: shortDay(list[0]!.startsAt), pdfNote: day(list[0]!.startsAt) },
    {
      key: 'change',
      label: t('Change', 'Cambio'),
      value: change.value === null ? '—' : change.value > 0 ? `+${change.value}` : change.value < 0 ? `−${Math.abs(change.value)}` : '0',
      note: t(`${n} visits scored`, `${n} visitas con dolor`),
      tone: change.value === null || change.value === 0 ? null : change.value < 0 ? 'better' : 'worse',
      valueCy: 'progress-change',
    },
  ]
})
const points = computed(() => scored.value.map((r) => ({ key: r.id, value: r.score!, text: String(r.score), date: shortDay(r.startsAt) })))
</script>

<template>
  <div ref="root" class="relative flex flex-col gap-6" data-cy="progress-tab" :data-ready="loading ? undefined : 'true'" :aria-busy="loading">
    <div class="flex min-h-9 flex-wrap items-center justify-between gap-3" data-pdf-skip>
      <PostureTextTabs v-if="tab" v-model="tab" large :label="t('Assessment', 'Valoración')" :options="tabs" />
      <!-- "···" and "Nueva valoración" of Postura and Sentadilla land here. -->
      <div v-show="tab === 'posture' || tab === 'squat'" ref="actions" class="ml-auto flex items-center gap-2 max-sm:flex-row-reverse" />
      <!-- The web's "Informe de revisión" (ProgressReportButton.vue) -->
      <slot v-if="tab === 'pain'" name="report" :root="root" :plan="plan" :disabled="loading || !scored.length" />
    </div>

    <template v-if="tab === 'pain'">
      <!-- On the web the plan is in the column beside the tabs. -->
      <p v-if="plan && props.can" class="text-[13px] text-ink-700" data-cy="progress-plan">
        <span class="text-ink-900">{{ plan.name }}</span> · {{ plan.total === null ? t(`${plan.done} visits, no end`, `${plan.done} visitas, sin fin`) : t(`${plan.done} of ${plan.total} visits`, `${plan.done} de ${plan.total} visitas`) }}
      </p>

      <div v-if="loading" class="space-y-3"><UiSkeleton class="h-20 w-full rounded-card" /><UiSkeleton class="h-56 w-full rounded-card" /></div>

      <UiEmptyState
        v-else-if="!scored.length"
        class="!px-0 !py-0"
        :title="t('No pain scores yet', 'Aún no hay dolor registrado')"
        :description="t('They are tapped beside the visit note on My Day, or given by the patient when they check in.', 'Se marca junto a la nota en Mi día, o lo da el paciente al registrar su llegada.')"
        data-cy="progress-empty"
      >
        <template #icon>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M3 15.5l4-4.5 3 2.5 6-7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M3 3v14h14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          </svg>
        </template>
      </UiEmptyState>

      <template v-else>
        <PostureFigures :items="figures" />

        <section class="mt-2 flex flex-col gap-3" data-pdf-block="image" data-pdf-span="12">
          <h3 class="border-b border-line-divider pb-3 text-[15px] font-medium text-ink-900">{{ t('Pain by visit', 'Dolor por visita') }}</h3>
          <PostureLineTrend :points="points" :range="[0, 10]" :aria-label="t(`Pain from ${first} to ${latest} over ${scored.length} visits`, `Dolor de ${first} a ${latest} en ${scored.length} visitas`)" data-cy="progress-chart" />
        </section>

        <section class="overflow-x-auto" data-pdf-block="table" :data-pdf-title="t('Visits', 'Visitas')">
          <table class="w-full text-[13.5px]" :class="listingsOn ? 'min-w-[480px]' : ''">
            <thead>
              <tr class="border-b border-line-divider text-left text-[12.5px] text-ink-muted">
                <th scope="col" class="py-2 pr-3 font-normal">{{ t('Date', 'Fecha') }}</th>
                <th scope="col" class="py-2 pr-3 font-normal">{{ t('Visit', 'Visita') }}</th>
                <th v-if="listingsOn" scope="col" class="py-2 pr-3 font-normal">{{ t('Listing', 'Listado') }}</th>
                <th scope="col" class="py-2 pr-3 font-normal">{{ t('Scored by', 'Marcado por') }}</th>
                <th scope="col" class="py-2 text-right font-normal">{{ t('Pain', 'Dolor') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in [...scored].reverse()" :key="r.id" class="border-b border-line-divider text-ink-900" data-cy="progress-row">
                <td class="whitespace-nowrap py-2.5 pr-3 tabular-nums">{{ day(r.startsAt) }}</td>
                <td class="py-2.5 pr-3">{{ r.type ?? '—' }}</td>
                <td v-if="listingsOn" class="py-2.5 pr-3">{{ r.listing || '—' }}</td>
                <td class="py-2.5 pr-3">{{ r.byPatient ? t('Patient, on arrival', 'Paciente, al llegar') : (r.practitioner ?? t('Practitioner', 'Profesional')) }}</td>
                <td class="py-2.5 text-right tabular-nums">{{ r.score }}</td>
              </tr>
            </tbody>
          </table>
        </section>
      </template>
    </template>

    <div v-if="moduleOn('posture')" :class="tab === 'posture' || tab === 'squat' ? '' : 'hidden'" :data-pdf-offstage="tab === 'pain' ? '' : undefined">
      <PostureSection :patient-id="patientId" :can="can" :mode="tab === 'squat' ? 'squat' : 'posture'" :actions-to="actions" :active="tab === 'posture' || tab === 'squat'" />
    </div>
    <RomProgress v-if="tab === 'rom'" :patient-id="patientId" />
  </div>
</template>
