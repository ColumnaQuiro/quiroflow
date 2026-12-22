<script setup lang="ts">
import { distinctPreferredName } from '~/utils/searchText'
import { patientAge } from '~/utils/patientAge'
import { formatPhoneDisplay } from '~/utils/phone'
import { clinicDateOf, DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'
import { pregnancyProgress, pregnancyWeeksLabel } from '~/utils/pregnancy'
import { formatTime } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import { openEndedPlanLabel, planVisitsToBook } from '~/utils/planRenewal'
import type { Tables } from '~/types/database.types'

// The patient, down the left of every tab of the record (canvas «Pacientes —
// lujo y simplicidad», option B, 11 Dec 2026 -- PracticeHub's layout).
//
// It replaces the banner across the top and the Overview's side column, which
// between them held the same facts in two shapes and only on some tabs. Now
// the order is fixed and the same everywhere: who, what they owe, what to
// watch for (first, because a missed red flag is the costly mistake), how the
// clinic groups them, the note pinned to them, their plan, how to reach them,
// their family. No cards: a heading, the facts, a hairline.
//
// The record's one summary request (patient_overview) is made here, because
// this is what is on screen on every tab; the Resumen tab no longer asks.
const props = defineProps<{
  patient: Tables<'patients'>
  /** What the patient can spend today; see UiBalancePill. */
  availableCents: number
  /** What is unpaid; see UiBalancePill. */
  outstandingCents: number
  sharedBonos?: { id: string; package_name: string; sessions_total: number; sessions_used: number; ownerName?: string }[]
  clinicName: string | null
  practitionerName: string | null
  canContact: boolean
  canMessage: boolean
  canEdit: boolean
  canBook: boolean
  primaryNumber: Tables<'patient_contact_numbers'> | null
  tutor: { id: string; first_name: string; last_name: string | null } | null
  backTo?: string
}>()

const emit = defineEmits<{
  updated: []
  photoUpdated: []
  book: []
  charge: []
  message: []
  /** The record's summary, for the Resumen tab, which no longer asks for it. */
  loaded: [overview: Record<string, unknown> | null, failed: boolean]
}>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
// "Plan de cuidados" for chiropractors, "Plan de tratamiento" for the rest (Settings › Clinic type).
const clinicType = useClinicType()
const { formatLongDate, formatWeekdayDate } = useDates()
const { can } = usePermission()
const sampleData = useSampleData()
onMounted(() => sampleData.ensure())

// -- Who -------------------------------------------------------------------
const fullName = computed(() => fullNameOf(props.patient))
const preferredName = computed(() => distinctPreferredName(props.patient.first_name, props.patient.last_name, props.patient.preferred_name))
const initials = computed(() => nameInitials(props.patient) || '?')
const age = computed(() => patientAge(props.patient.date_of_birth))
const GENDER: Record<string, () => string> = {
  male: () => t('Male', 'Hombre'),
  female: () => t('Female', 'Mujer'),
  other: () => t('Other', 'Otro'),
}
// "Nº 202600103 · Hombre" then "38 años · 30 ene 1988": the number is the
// clinic's own reference (an imported record's), when there is one.
const metaLine = computed(() => {
  const parts: string[] = []
  if (props.patient.external_reference) parts.push(`${t('No.', 'Nº')} ${props.patient.external_reference}`)
  const g = props.patient.gender ? GENDER[props.patient.gender]?.() : null
  if (g) parts.push(g)
  return parts.join(' · ')
})
const ageLine = computed(() => {
  const parts: string[] = []
  if (age.value !== null) parts.push(t(`${age.value} years old`, `${age.value} años`))
  if (props.patient.date_of_birth) parts.push(formatLongDate(props.patient.date_of_birth))
  return parts.join(' · ')
})
const pregnancy = computed(() => (props.patient.pregnancy_due_date ? pregnancyProgress(props.patient.pregnancy_due_date, clinicDateOf(new Date(), DEFAULT_CLINIC_TIMEZONE)) : null))

// -- Money: one line, UiBalancePill's figures in words. The detail is Dinero's.
const balanceSettled = computed(() => props.outstandingCents <= 0 && props.availableCents <= 0 && !(props.sharedBonos ?? []).some((b) => b.sessions_total > b.sessions_used))

// -- The record's summary, once ----------------------------------------------
interface ApptRow { id: string; starts_at: string; confirmation_status?: string | null; appointment_types: { name: string } | null }
interface PlanRow { id: string; name: string; total_visits: number | null; frequency_value: number; frequency_unit: string; visits_per_period: number | null; started_at: string | null; payment_kind: string | null; package_purchase_id: string | null; patient_membership_id: string | null; ended_at?: string | null }
type BonoRow = { id: string; package_name: string; sessions_total: number; sessions_used: number; is_closed: boolean; patients?: { first_name: string; last_name: string | null } | null }
interface OverviewData {
  next_appointment: ApptRow | null
  unpaid_invoices: { invoice_number: string; total_cents: number; created_at: string }[]
  awaiting_docs: { id: string; title: string; created_at: string }[]
  plan: PlanRow | null
  plan_completed: number
  plan_scheduled: number
  plan_upcoming: number
  plan_bono: { package_name: string; sessions_total: number; sessions_used: number; is_closed: boolean } | null
  plan_membership: { membership_name: string; price_cents: number; status: string; billing_interval: string | null; billing_interval_count: number | null } | null
  plan_visits: { starts_at: string; status: string }[]
  bonos_own: BonoRow[]
  bonos_shared: { package_purchases: BonoRow | null }[]
  family_links: unknown[]
  family_managers: unknown[]
}
const overview = ref<OverviewData | null>(null)
// The last read failed: a retry is offered where each answer would be,
// instead of answers a failed read would give ("no plan").
const failed = ref(false)
const overviewFailed = computed(() => failed.value && !overview.value)
const loading = ref(true)
const retrying = ref(false)
let run = 0
async function load() {
  const mine = ++run
  const { data, error } = await supabase.rpc('patient_overview' as never, { p_patient_id: props.patient.id, p_now: new Date().toISOString() } as never)
  if (mine !== run) return
  failed.value = !!error || !data
  if (!failed.value) overview.value = data as unknown as OverviewData
  loading.value = false
  emit('loaded', overview.value as unknown as Record<string, unknown> | null, overviewFailed.value)
}
async function retry() {
  if (retrying.value) return
  retrying.value = true
  try {
    await load()
  } finally {
    retrying.value = false
  }
}
watch(() => props.patient.id, () => { loading.value = true; overview.value = null; load() }, { immediate: true })
// A tab that changed what the notices report asks for a fresh read.
watch(usePatientRecordRefresh().tick, () => load())
defineExpose({ reload: load })

// -- Avisos ----------------------------------------------------------------
// Red first and in red, then what would make the desk act differently. Each
// line is a fact with, where there is one, the thing to do about it.
interface Notice { key: string; label?: string; tone?: 'danger' | 'warning'; text: string; action?: { label: string; go: () => void }; to?: string; cy?: string }
const notices = computed<Notice[]>(() => {
  const out: Notice[] = []
  const p = props.patient
  if (p.red_flags?.trim()) out.push({ key: 'red', label: t('Red flag', 'Señal roja'), tone: 'danger', text: p.red_flags.trim(), cy: 'record-red-flags' })
  if (p.yellow_flags?.trim()) out.push({ key: 'yellow', label: t('Yellow flag', 'Señal amarilla'), tone: 'warning', text: p.yellow_flags.trim(), cy: 'record-yellow-flags' })
  const o = overview.value
  if (o?.unpaid_invoices?.length) {
    const owed = o.unpaid_invoices.reduce((s, i) => s + i.total_cents, 0)
    out.push({
      key: 'unpaid',
      tone: 'danger',
      text: t(`${formatMoney(owed)} unpaid since ${formatLongDate(o.unpaid_invoices[0].created_at)}`, `${formatMoney(owed)} sin pagar desde el ${formatLongDate(o.unpaid_invoices[0].created_at)}`),
      action: props.canEdit && can('billing_history_view') ? { label: t('Collect', 'Cobrar'), go: () => emit('charge') } : undefined,
      cy: 'record-unpaid',
    })
  }
  for (const doc of o?.awaiting_docs ?? []) {
    out.push({
      key: `doc-${doc.id}`,
      text: t(`${doc.title}: sent ${formatLongDate(doc.created_at)}, not returned`, `${doc.title}: enviado el ${formatLongDate(doc.created_at)}, sin devolver`),
      to: `/patients/${p.id}?tab=attachments`,
    })
  }
  if (pregnancy.value) out.push({ key: 'pregnancy', text: `${t('Pregnant', 'Embarazada')} · ${pregnancyWeeksLabel(pregnancy.value, t)}`, cy: 'banner-pregnancy' })
  // A sample patient is do-not-contact by construction (20261214074836_sample_data.sql): say why, not alarm.
  if (p.do_not_contact && sampleData.isSample(p.id)) out.push({ key: 'dnc', text: t('Sample patient: never contacted', 'Paciente de ejemplo: nunca se le contacta') })
  else if (p.do_not_contact) out.push({ key: 'dnc', tone: 'danger', text: t('Do not contact', 'No contactar') })
  // Not an alarm: staff still call them. Said here because the setting itself
  // lives two clicks away, in Edit details (utils/channels.ts).
  else {
    const noAuto = noAutoMessagesLabel(p.reminder_channel, p.confirmation_channel)
    if (noAuto) out.push({ key: 'no-auto', text: t(noAuto[0], noAuto[1]), cy: 'record-no-auto-messages' })
  }
  if (o && !failed.value) {
    if (o.next_appointment) {
      const a = o.next_appointment
      out.push({ key: 'next', text: `${t('Next visit', 'Próxima cita')}: ${formatWeekdayDate(a.starts_at)}, ${formatTime(a.starts_at)}${a.appointment_types?.name ? ` · ${a.appointment_types.name}` : ''} · ${a.confirmation_status === 'confirmed' ? t('Confirmed', 'Confirmada') : t('Not confirmed', 'Sin confirmar')}`, to: `/patients/${p.id}?tab=appointments`, cy: 'record-next' })
    } else {
      out.push({ key: 'next', text: t('No future appointment', 'Sin cita futura'), action: props.canBook ? { label: t('Book', 'Reservar'), go: () => emit('book') } : undefined, cy: 'record-next' })
    }
  }
  return out
})

// Red and yellow flags and tags are edited in the one form that already does
// them (PatientsFlagsPanel), in a dialog, as the Clinical tab does.
const flagsOpen = ref(false)
function closeFlags() {
  flagsOpen.value = false
  emit('updated')
}
const detailsOpen = ref(false)

// -- Plan -------------------------------------------------------------------
const plan = computed(() => overview.value?.plan ?? null)
const planCompleted = computed(() => (plan.value ? overview.value?.plan_completed ?? 0 : 0))
const planPercent = computed(() => {
  const total = plan.value?.total_visits
  return total && total > 0 ? Math.min(100, Math.round((planCompleted.value / total) * 100)) : 0
})
// Closed (care_plans.ended_at: they left it, «Cancelar todas»): it says so, and
// nothing asks for their next visit or offers to book the rest.
const planEnded = computed(() => !!plan.value?.ended_at)
const planToBook = computed(() => (plan.value && !planEnded.value ? planVisitsToBook(plan.value, planCompleted.value, overview.value?.plan_scheduled ?? 0) : 0))
const planBookLabel = computed(() => {
  const n = planToBook.value
  if (plan.value?.total_visits === null) return n === 1 ? t('Book the next visit', 'Reservar la próxima visita') : t(`Book the next ${n} visits`, `Reservar las próximas ${n} visitas`)
  return n === 1 ? t('Book the 1 visit left', 'Reservar la visita que falta') : t(`Book the ${n} visits left`, `Reservar las ${n} visitas que faltan`)
})
// Period by period only for someone who sees every visit, or a colleague's
// attended visit would read as one missed.
const seesAllVisits = computed(() => store.isOwner || store.permissions.calendar_scope === 'all')
const planPaymentPreload = computed(() => (overview.value ? { bono: overview.value.plan_bono ?? null, membership: overview.value.plan_membership ?? null } : undefined))
const bonosPreload = computed(() => (overview.value ? { own: overview.value.bonos_own ?? [], shared: overview.value.bonos_shared ?? [] } : overviewFailed.value ? undefined : null))
const planLine = computed(() => {
  const p = plan.value
  if (!p) return ''
  const pos = p.total_visits === null
    ? (p.started_at ? openEndedPlanLabel(planCompleted.value, p.started_at, t) : t(`maintenance visit ${planCompleted.value}`, `visita ${planCompleted.value} de mantenimiento`))
    : t(`${Math.min(planCompleted.value, p.total_visits)} of ${p.total_visits}`, `${Math.min(planCompleted.value, p.total_visits)} de ${p.total_visits}`)
  if (p.ended_at) return [pos, t(`closed on ${formatLongDate(p.ended_at)}`, `cerrado el ${formatLongDate(p.ended_at)}`)].join(' · ')
  const since = p.total_visits === null || !p.started_at ? null : t(`since ${formatLongDate(p.started_at)}`, `desde el ${formatLongDate(p.started_at)}`)
  return [pos, carePlanCadenceLabel(p, t), since].filter(Boolean).join(' · ')
})

// -- Contact -----------------------------------------------------------------
const phone = computed(() => (props.primaryNumber ? formatPhoneDisplay(props.primaryNumber.number, props.primaryNumber.country_code) : null))
const telHref = computed(() => (phone.value ? `tel:${phone.value.replace(/[^\d+]/g, '')}` : null))
const copied = ref<'phone' | 'email' | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | undefined
async function copy(value: string, which: 'phone' | 'email') {
  try {
    await navigator.clipboard.writeText(value)
    copied.value = which
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => (copied.value = null), 1800)
  } catch {
    // Clipboard blocked; the value is selectable on screen either way.
  }
}
onBeforeUnmount(() => clearTimeout(copiedTimer))
const showClinic = computed(() => store.clinics.length > 1 && !!props.clinicName)

const familyPreload = computed(() => (overview.value ? { links: overview.value.family_links ?? [], managers: overview.value.family_managers ?? [] } : overviewFailed.value ? undefined : null))

const H3 = 'text-[14px] font-medium text-ink-900'
const ICON_BTN = '-my-1 flex h-7 w-7 items-center justify-center rounded-ctlSm text-ink-muted2 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-10 touch:w-10'
</script>

<template>
  <aside class="flex flex-col text-ink-700" data-cy="patient-record-column" :aria-label="t('Patient', 'Paciente')">
    <!-- Who -->
    <div class="flex items-start gap-3 pb-4">
      <NuxtLink
        :to="backTo ?? '/patients'"
        :aria-label="backTo?.startsWith('/calendar') ? t('Back to the calendar', 'Volver a la agenda') : t('Back to patients', 'Volver a pacientes')"
        :title="backTo?.startsWith('/calendar') ? t('Back to the calendar', 'Volver a la agenda') : t('Back to patients', 'Volver a pacientes')"
        data-cy="patient-back"
        class="-ml-2 mt-2.5 hidden h-7 w-7 shrink-0 items-center justify-center rounded-ctlSm text-ink-muted2 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus lg:flex"
      >
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5"><path d="M10 3.5L5 8l5 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </NuxtLink>
      <PatientsPhotoUpload class="shrink-0" :patient-id="patient.id" :photo-storage-path="patient.photo_storage_path" :initials="initials" @uploaded="emit('photoUpdated')" />
      <div class="min-w-0 flex-1">
        <h1 class="text-[18px] font-semibold leading-tight tracking-tightTitle text-ink-900 [overflow-wrap:anywhere]"><span class="pii">{{ fullName || t('Unnamed patient', 'Paciente sin nombre') }}</span> <PatientsSampleMark :patient-id="patient.id" class="relative -top-px ml-1 align-middle" /></h1>
        <p v-if="preferredName" class="text-[13px] text-ink-muted" data-cy="banner-preferred-name">“<span class="pii">{{ preferredName }}</span>”</p>
        <p v-if="metaLine || patient.status !== 'active' || patient.is_minor" class="mt-0.5 text-[12.5px] text-ink-muted2">
          {{ metaLine }}<template v-if="patient.is_minor">{{ metaLine ? ' · ' : '' }}{{ t('Minor', 'Menor') }}</template><template v-if="patient.status !== 'active'">{{ metaLine || patient.is_minor ? ' · ' : '' }}<span data-cy="record-inactive">{{ patientStatusLabel(patient.status, patient.gender, t) }}</span></template>
        </p>
        <p v-if="ageLine" class="text-[12.5px] tabular-nums text-ink-muted2">{{ ageLine }}</p>
        <p v-if="!canEdit" class="text-[12.5px] text-ink-muted2">{{ t('View only', 'Solo lectura') }}</p>
      </div>
      <!-- A phone's actions: the page passes them here only when narrow. -->
      <div v-if="$slots.actions" class="-mr-2 shrink-0"><slot name="actions" /></div>
    </div>
    <p class="pb-[18px] text-[13.5px]" data-cy="record-balance">
      <UiBalancePill v-if="!balanceSettled" plain :available-cents="availableCents" :outstanding-cents="outstandingCents" :shared-bonos="sharedBonos" :patient-id="patient.id" />
      <template v-else>
        <span class="tabular-nums text-ink-900">{{ t('Balance', 'Saldo') }} {{ formatMoney(0) }}</span>
        <span class="text-ink-muted2"> · {{ t('settled', 'al día') }}</span>
      </template>
    </p>

    <!-- Phone: the three things a thumb reaches for. -->
    <div v-if="canMessage || canBook" class="flex gap-2 pb-4 lg:hidden">
      <a v-if="canMessage && telHref" :href="telHref" class="flex h-[46px] flex-1 items-center justify-center rounded-ctl border border-line-control text-[14px] text-ink-700">{{ t('Call', 'Llamar') }}</a>
      <button v-if="canMessage" type="button" class="flex h-[46px] flex-1 items-center justify-center rounded-ctl border border-line-control text-[14px] text-ink-700" @click="emit('message')">{{ t('Message', 'Mensaje') }}</button>
      <button v-if="canBook" type="button" class="flex h-[46px] flex-1 items-center justify-center rounded-ctl bg-brand text-[14px] text-brand-on" @click="emit('book')">{{ t('Book', 'Reservar') }}</button>
    </div>

    <!-- Avisos -->
    <section class="border-t border-line-divider py-[18px]" data-cy="record-notices" aria-labelledby="rc-notices">
      <div class="flex items-center">
        <h2 id="rc-notices" :class="H3" class="flex-1">{{ t('Notices', 'Avisos') }}</h2>
        <button v-if="canEdit" type="button" :class="ICON_BTN" :title="t('Add a notice', 'Añadir aviso')" :aria-label="t('Add a notice', 'Añadir aviso')" data-cy="record-notice-add" @click="flagsOpen = true">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" class="h-4 w-4"><path d="M8 3v10M3 8h10" /></svg>
        </button>
      </div>
      <div v-if="loading && !notices.length" class="mt-3 space-y-2"><UiSkeleton class="h-3.5 w-full rounded-ctlSm" /><UiSkeleton class="h-3.5 w-2/3 rounded-ctlSm" /></div>
      <ul v-else class="mt-3 flex flex-col gap-2 text-[13.5px] leading-[1.45]">
        <li v-for="n in notices" :key="n.key" class="flex items-baseline gap-2" :data-cy="n.cy">
          <p class="min-w-0 flex-1 whitespace-pre-line break-words">
            <template v-if="n.label"><span :class="n.tone === 'danger' ? 'text-danger-text' : 'text-warning-text'">{{ n.label }}</span> · </template>
            <NuxtLink v-if="n.to" :to="n.to" class="outline-none hover:underline focus-visible:shadow-focus" :class="n.tone === 'danger' && !n.label ? 'text-danger-text' : 'text-ink-900'">{{ n.text }}</NuxtLink>
            <span v-else :class="n.tone === 'danger' && !n.label ? 'text-danger-text' : 'text-ink-900'">{{ n.text }}</span>
          </p>
          <button v-if="n.action" type="button" class="shrink-0 text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px] outline-none hover:decoration-ink-700 focus-visible:shadow-focus" @click="n.action.go()">{{ n.action.label }}</button>
        </li>
        <li v-if="patient.is_minor && tutor" class="text-ink-900">
          {{ t('Messages go to', 'Los mensajes van a') }}
          <NuxtLink :to="`/patients/${tutor.id}`" class="underline decoration-line-control underline-offset-[3px] hover:decoration-ink-700"><span class="pii">{{ fullNameOf(tutor) }}</span></NuxtLink>
        </li>
        <li v-else-if="patient.is_minor" class="text-danger-text">{{ t('No tutor linked: their messages reach nobody', 'Sin tutor vinculado: sus mensajes no llegan a nadie') }}</li>
        <template v-if="failed">
          <li class="text-ink-muted2" data-cy="overview-next-failed">
            {{ t("Couldn't load their appointments.", 'No se han podido cargar sus citas.') }}
            <button type="button" class="underline decoration-line-control underline-offset-[3px] disabled:opacity-50" :disabled="retrying" @click="retry">{{ t('Try again', 'Reintentar') }}</button>
          </li>
          <li class="text-ink-muted2" data-cy="overview-attention-failed">{{ t("Couldn't check for unpaid charges or forms not returned.", 'No se ha podido comprobar si hay cargos sin pagar o formularios sin devolver.') }}</li>
        </template>
      </ul>
    </section>

    <!-- Tipo y etiquetas -->
    <section class="border-t border-line-divider py-[18px]" data-cy="record-types-tags" aria-labelledby="rc-types">
      <div class="flex items-center">
        <h2 id="rc-types" :class="H3" class="flex-1">{{ t('Type and tags', 'Tipo y etiquetas') }}</h2>
        <button v-if="canEdit" type="button" :class="ICON_BTN" :title="t('Add a tag', 'Añadir etiqueta')" :aria-label="t('Add a tag', 'Añadir etiqueta')" data-cy="record-tag-add" @click="flagsOpen = true">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" class="h-4 w-4"><path d="M8 3v10M3 8h10" /></svg>
        </button>
      </div>
      <dl class="mt-3 grid grid-cols-[74px_1fr] gap-x-3 gap-y-2 text-[13.5px]">
        <dt class="text-ink-muted2">{{ t('Type', 'Tipo') }}</dt>
        <dd class="min-w-0"><PatientsTypesInline :patient-id="patient.id" :can-edit="canEdit" /></dd>
        <dt class="text-ink-muted2">{{ t('Tags', 'Etiquetas') }}</dt>
        <dd class="min-w-0 break-words" :class="patient.tags.length ? 'text-ink-900' : 'text-ink-muted2'" data-cy="record-tags">{{ patient.tags.length ? patient.tags.join(' · ') : t('None', 'Ninguna') }}</dd>
      </dl>
    </section>

    <!-- Nota fija: edited where it is. -->
    <div class="border-t border-line-divider py-[18px]"><PatientsStickyNotePanel :key="patient.id" :patient-id="patient.id" /></div>

    <!-- Plan de cuidados -->
    <section class="border-t border-line-divider py-[18px]" data-cy="record-plan" aria-labelledby="rc-plan">
      <div class="flex items-center">
        <h2 id="rc-plan" :class="H3" class="flex-1">{{ clinicType.planWord.value }}</h2>
        <NuxtLink :to="`/patients/${patient.id}?tab=clinical`" :class="ICON_BTN" :title="t('Open the care plan', 'Abrir el plan de cuidados')" :aria-label="t('Open the care plan', 'Abrir el plan de cuidados')">
          <UiChevron dir="right" />
        </NuxtLink>
      </div>
      <UiSkeleton v-if="loading" class="mt-3 h-3.5 w-40 rounded-ctlSm" />
      <p v-else-if="failed" class="mt-3 text-[13.5px] text-ink-muted2" data-cy="overview-plan-failed">
        {{ t("Couldn't load their care plan.", 'No se ha podido cargar su plan de cuidados.') }}
        <button type="button" class="underline decoration-line-control underline-offset-[3px] disabled:opacity-50" :disabled="retrying" @click="retry">{{ t('Try again', 'Reintentar') }}</button>
      </p>
      <template v-else-if="plan">
        <p class="mt-3 text-[13.5px]" :data-cy="plan.total_visits === null ? 'overview-plan-open-ended' : undefined"><span class="text-ink-900">{{ plan.name }}</span><span class="text-ink-muted2"> · {{ planLine }}</span></p>
        <div v-if="plan.total_visits" class="mt-2 h-[3px] rounded-[2px] bg-line-divider" aria-hidden="true"><div class="h-[3px] rounded-[2px] bg-ink-900" :style="{ width: `${planPercent}%` }" /></div>
        <p v-if="plan.total_visits === null && !planEnded && (overview?.plan_upcoming ?? 0) === 0" class="mt-2 text-[13.5px] text-warning-text" data-cy="overview-plan-no-next">
          {{ t('No next visit booked.', 'No tiene la próxima visita reservada.') }}
        </p>
        <PatientsPlanPayment :plan="plan" :visits-left="plan.total_visits === null ? 0 : Math.max(0, plan.total_visits - planCompleted)" :preloaded="planPaymentPreload" />
        <NuxtLink v-if="planToBook > 0 && canBook" :to="{ path: '/calendar', query: { patient: patient.id, repeat: 'plan' } }" class="mt-2.5 inline-block text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-700" data-cy="overview-plan-book">
          {{ planBookLabel }}
        </NuxtLink>
        <PatientsPlanPeriods v-if="plan.started_at && seesAllVisits" :patient-id="patient.id" :plan="{ ...plan, started_at: plan.started_at }" :preloaded-visits="overview?.plan_visits" />
      </template>
      <p v-else class="mt-3 text-[13.5px] text-ink-muted2">{{ t('No plan.', 'Sin plan.') }}</p>
    </section>

    <!-- Bonos (each with what is left) and a pregnancy: each leaves itself
         out when there is nothing to show, and the hairline with it. -->
    <div class="border-t border-line-divider py-[18px] empty:hidden"><PatientsBonosCard :patient-id="patient.id" :preloaded="bonosPreload" /></div>
    <div class="border-t border-line-divider py-[18px] empty:hidden"><PatientsPregnancyCard :patient="patient" @updated="emit('updated')" /></div>

    <!-- Contacto -->
    <section class="border-t border-line-divider py-[18px]" data-cy="record-contact" aria-labelledby="rc-contact">
      <div class="flex items-center">
        <h2 id="rc-contact" :class="H3" class="flex-1">{{ t('Contact', 'Contacto') }}</h2>
        <button type="button" :class="ICON_BTN" :title="canEdit ? t('Edit all details', 'Editar todos los datos') : t('View all details', 'Ver todos los datos')" data-cy="record-details" @click="detailsOpen = true">
          <span class="sr-only">{{ canEdit ? t('Edit all details', 'Editar todos los datos') : t('View all details', 'Ver todos los datos') }}</span>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4"><path d="M10.5 2.5l3 3-8 8H2.5v-3z" /></svg>
        </button>
      </div>
      <ul class="mt-3 flex flex-col gap-2 text-[13.5px]">
        <li v-if="phone" class="flex items-center gap-2.5">
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-muted2"><path d="M5.2 2.8 6.6 5.4 5.3 6.7a7.6 7.6 0 0 0 4 4l1.3-1.3 2.6 1.4-.5 2.2c-4.6.6-8.9-3.7-8.3-8.3z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" /></svg>
          <!-- The flag reads before the dial code in a clinic with patients from several countries. -->
          <span v-if="primaryNumber" aria-hidden="true">{{ countryByCode(primaryNumber.country_code).flag }}</span>
          <a v-if="telHref && canMessage" :href="telHref" class="tabular-nums text-ink-900 hover:underline"><span class="pii">{{ phone }}</span></a>
          <span v-else class="tabular-nums text-ink-900"><span class="pii">{{ phone }}</span></span>
          <button type="button" :aria-label="t('Copy phone number', 'Copiar teléfono')" :title="t('Copy phone number', 'Copiar teléfono')" class="flex h-5 w-5 items-center justify-center rounded text-ink-faint outline-none hover:text-ink-700 focus-visible:shadow-focus" @click="copy(phone, 'phone')">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3 w-3"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6" stroke="currentColor" stroke-width="1.3" /><path d="M10.5 5.5v-1a1.6 1.6 0 0 0-1.6-1.6H4a1.6 1.6 0 0 0-1.6 1.6v4.9c0 .9.7 1.6 1.6 1.6h1" stroke="currentColor" stroke-width="1.3" /></svg>
          </button>
          <span v-if="copied === 'phone'" class="text-[12px] text-ink-muted2">{{ t('Copied', 'Copiado') }}</span>
        </li>
        <li v-if="patient.email" class="flex min-w-0 items-center gap-2.5">
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-muted2"><rect x="2" y="3.8" width="12" height="8.4" rx="1.6" stroke="currentColor" stroke-width="1.3" /><path d="m2.4 4.6 5.6 3.8 5.6-3.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg>
          <span class="truncate text-ink-900" :title="patient.email"><span class="pii">{{ patient.email }}</span></span>
          <button type="button" :aria-label="t('Copy email address', 'Copiar correo')" :title="t('Copy email address', 'Copiar correo')" class="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-faint outline-none hover:text-ink-700 focus-visible:shadow-focus" @click="copy(patient.email!, 'email')">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3 w-3"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6" stroke="currentColor" stroke-width="1.3" /><path d="M10.5 5.5v-1a1.6 1.6 0 0 0-1.6-1.6H4a1.6 1.6 0 0 0-1.6 1.6v4.9c0 .9.7 1.6 1.6 1.6h1" stroke="currentColor" stroke-width="1.3" /></svg>
          </button>
          <span v-if="copied === 'email'" class="shrink-0 text-[12px] text-ink-muted2">{{ t('Copied', 'Copiado') }}</span>
        </li>
        <li v-if="practitionerName" class="flex items-center gap-2.5">
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-muted2"><circle cx="8" cy="5.5" r="2.5" stroke="currentColor" stroke-width="1.3" /><path d="M3 13.5c.6-2.4 2.6-3.8 5-3.8s4.4 1.4 5 3.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg>
          <span class="text-ink-900"><span class="sr-only">{{ t('Practitioner', 'Profesional') }}: </span>{{ practitionerName }}</span>
        </li>
        <li v-if="showClinic" class="flex items-center gap-2.5">
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-muted2"><path d="M2.5 13.5h11M3.5 13.5V4.2l4.5-1.7 4.5 1.7v9.3M6.5 13.5v-3h3v3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span class="text-ink-900"><span class="sr-only">{{ t('Clinic', 'Clínica') }}: </span>{{ clinicName }}</span>
        </li>
        <!-- A minor's messages go to their tutor, so the tutor is who gets the app. -->
        <li v-if="!patient.is_minor" class="flex items-center gap-2.5 text-[13px]">
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-muted2"><rect x="4.5" y="1.75" width="7" height="12.5" rx="1.5" stroke="currentColor" stroke-width="1.3" /><path d="M7.25 12h1.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg>
          <PatientsAppStatus :patient-id="patient.id" :user-id="patient.user_id" :first-name="patient.first_name" :preferred-language="patient.preferred_language" :can-contact="canContact && !patient.do_not_contact" />
        </li>
        <li v-if="!phone && !patient.email" class="text-ink-muted2">{{ t('No phone or email.', 'Sin teléfono ni correo.') }}</li>
      </ul>
    </section>

    <!-- Familia -->
    <div class="border-t border-line-divider py-[18px]">
      <PatientsFamilyCard :patient="patient" :preloaded="familyPreload" />
    </div>

    <div v-if="flagsOpen" v-backdrop-close="closeFlags" class="fixed inset-0 z-30 flex items-center justify-center bg-scrim/40 p-4">
      <div role="dialog" aria-modal="true" :aria-label="t('Notices and tags', 'Avisos y etiquetas')" class="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-card bg-surface p-5 shadow-drawer">
        <div class="flex items-center justify-between">
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('Notices and tags', 'Avisos y etiquetas') }}</h2>
          <button type="button" :aria-label="t('Close', 'Cerrar')" class="-m-2 p-2 text-ink-faint hover:text-ink-600" @click="closeFlags"><UiCloseIcon /></button>
        </div>
        <div class="mt-4"><PatientsFlagsPanel :patient-id="patient.id" start-editing @done="closeFlags" /></div>
      </div>
    </div>
    <PatientsDetailsDialog v-if="detailsOpen" :patient="patient" @close="detailsOpen = false" @updated="detailsOpen = false; emit('updated')" />
  </aside>
</template>
