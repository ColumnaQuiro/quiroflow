<script setup lang="ts">
import { formatTime } from '~/utils/billing'

// Beside an Inbox thread: the patient behind it, so a reply about a visit can
// be written without leaving to look it up. Balance and bono come from the
// same summary the patient record uses, so the two never disagree.
const props = defineProps<{ patientId: string }>()
const supabase = useSupabaseClient()
const t = useT()
const today = useClinicToday()
const { formatShortDate } = useDates()

const { outstandingCents, availableCents, activePackages } = usePatientFinancialSummary(() => props.patientId)

interface Visit {
  starts_at: string
  team_members: { full_name: string } | null
  appointment_types: { name: string } | null
  clinics: { name: string } | null
}
const name = ref('')
const phone = ref<string | null>(null)
const next = ref<Visit | null>(null)
const last = ref<Visit | null>(null)
const recall = ref<{ status: string | null; snoozedUntil: string | null; days: number | null }>({ status: null, snoozedUntil: null, days: null })
const ready = ref(false)

onMounted(async () => {
  const now = new Date().toISOString()
  const visitCols = 'starts_at, team_members(full_name), appointment_types(name), clinics(name)'
  const [p, numbers, upcoming, past, candidate] = await Promise.all([
    supabase.from('patients').select('first_name, last_name, recall_status, recall_snoozed_until').eq('id', props.patientId).maybeSingle(),
    supabase.from('patient_contact_numbers').select('number, country_code, is_whatsapp').eq('patient_id', props.patientId),
    supabase.from('appointments').select(visitCols).eq('patient_id', props.patientId).is('deleted_at', null).neq('status', 'cancelled').gte('starts_at', now).order('starts_at').limit(1).maybeSingle(),
    supabase.from('appointments').select(visitCols).eq('patient_id', props.patientId).is('deleted_at', null).not('status', 'in', '(cancelled,no_show)').lt('starts_at', now).order('starts_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('recall_candidates').select('days_since_last_appointment').eq('patient_id', props.patientId).maybeSingle(),
  ])
  name.value = p.data ? fullNameOf(p.data) : ''
  const n = (numbers.data ?? []).find((x) => x.is_whatsapp) ?? numbers.data?.[0]
  phone.value = n?.number ?? null
  next.value = (upcoming.data as unknown as Visit) ?? null
  last.value = (past.data as unknown as Visit) ?? null
  recall.value = { status: p.data?.recall_status ?? null, snoozedUntil: p.data?.recall_snoozed_until ?? null, days: candidate.data?.days_since_last_appointment ?? null }
  ready.value = true
})

function when(v: Visit) {
  return `${new Date(v.starts_at).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'short', day: 'numeric', month: 'short' })} · ${formatTime(v.starts_at)}`
}
const recallText = computed(() => {
  if (next.value) return t('Up to date: has a visit booked.', 'Al día: tiene cita reservada.')
  if (recall.value.status === 'dismissed') return t('Dismissed from recalls.', 'Descartado de recordatorios.')
  if (recall.value.snoozedUntil && recall.value.snoozedUntil > today.value) {
    return t(`Snoozed until ${formatShortDate(recall.value.snoozedUntil)}.`, `Pospuesto hasta el ${formatShortDate(recall.value.snoozedUntil)}.`)
  }
  if (recall.value.days !== null) {
    const w = Math.floor(recall.value.days / 7)
    return w >= 1 ? t(`${w} weeks since the last visit, nothing booked.`, `${w} semanas desde la última visita, sin cita.`) : t('Seen recently, nothing booked.', 'Vino hace poco, sin cita.')
  }
  return t('No visits yet.', 'Aún sin visitas.')
})
const bonos = computed(() => activePackages.value.filter((b) => b.sessions_total > b.sessions_used))

const iconBtn = 'flex h-9 touch:h-11 w-9 touch:w-11 shrink-0 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus'
const row = 'flex flex-col gap-[3px] border-b border-line-row py-[13px] last:border-b-0'
const rowLabel = 'text-[12px] text-ink-muted'
</script>

<template>
  <!-- On white beside the thread, no cards: the name with what they owe or
  hold right beside it (nothing at 0), the two ways out as icons named on
  hover, then plain rows between hairlines. -->
  <aside :aria-label="t('Patient', 'Paciente')" class="w-[280px] shrink-0 flex-col overflow-y-auto border-l border-line bg-surface px-[22px] py-[18px] 2xl:w-[320px]" data-cy="inbox-patient-panel" :data-ready="ready ? 'true' : undefined">
    <div class="flex items-start gap-0.5">
      <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5 pt-1.5">
        <strong class="text-[15px] font-semibold text-ink-900"><span class="pii">{{ name }}</span></strong>
        <UiBalancePill class="whitespace-nowrap" :available-cents="availableCents" :outstanding-cents="outstandingCents" :shared-bonos="activePackages.filter((p) => p.shared)" :patient-id="patientId" />
      </div>
      <NuxtLink
        :to="`/calendar?patient=${patientId}`"
        :class="iconBtn"
        :aria-label="t('Book visit', 'Reservar cita')"
        :data-tip="t('Book visit', 'Reservar cita')"
        data-cy="inbox-panel-book"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3M8 8.5v3M6.5 10h3" /></svg>
      </NuxtLink>
      <NuxtLink
        :to="`/patients/${patientId}`"
        :class="iconBtn"
        :aria-label="t('Open record', 'Abrir ficha')"
        :data-tip="t('Open record', 'Abrir ficha')"
        data-cy="inbox-panel-record"
      >
        <PatientsLedgerIcon name="open" class="h-4 w-4" />
      </NuxtLink>
    </div>
    <p v-if="phone" class="mb-1.5 mt-1.5 text-[12.5px] tabular-nums text-ink-muted"><span class="pii">{{ phone }}</span></p>
    <div :class="row" data-cy="inbox-panel-next">
      <span :class="rowLabel">{{ t('Next visit', 'Próxima cita') }}</span>
      <template v-if="next">
        <span class="text-[13.5px] tabular-nums text-ink-900">{{ when(next) }}</span>
        <span class="text-[12.5px] text-ink-muted">{{ [next.appointment_types?.name, next.team_members?.full_name, next.clinics?.name].filter(Boolean).join(' · ') }}</span>
      </template>
      <span v-else class="text-[13.5px] text-ink-900">{{ t('Nothing booked', 'Sin próxima cita') }}</span>
    </div>
    <div :class="row">
      <span :class="rowLabel">{{ t('Last visit', 'Última visita') }}</span>
      <span class="text-[13.5px] tabular-nums text-ink-900">{{ last ? formatShortDate(last.starts_at) : '—' }}</span>
    </div>
    <div :class="row" data-cy="inbox-panel-recall">
      <span :class="rowLabel">{{ t('Recall', 'Recordatorio') }}</span>
      <span class="text-[13.5px] text-ink-900">{{ recallText }}</span>
    </div>
    <div v-if="bonos.length" :class="row">
      <span :class="rowLabel">{{ t('Bono', 'Bono') }}</span>
      <span v-for="b in bonos" :key="b.id" class="text-[13.5px] text-ink-900">{{ b.package_name }} · {{ t(`${b.sessions_total - b.sessions_used} left`, `quedan ${b.sessions_total - b.sessions_used}`) }}</span>
    </div>
  </aside>
</template>
