<script setup lang="ts">
// Recuperaciones › Planes con retraso: patients on an active care plan whose
// next visit is overdue by the plan's own cadence, with nothing booked
// (care_plan_continuity_alerts). It was its own page, Care Plan Alerts
// (/care-plan-alerts, now a redirect here), beside three other lists that
// went elsewhere: re-exams booked as another type and frequency changes to
// the Panel's «Para mirar», home exercises not done to Ejercicios › No los
// hacen. This is the same "who is falling off their treatment" queue as the
// tab beside it, so it lives with it.
interface AlertRow {
  patient_id: string
  first_name: string
  last_name: string | null
  preferred_language: string | null
  care_plan_name: string | null
  frequency_value: number
  frequency_unit: 'week' | 'month'
  visits_per_period: number | null
  /** null: a plan with no end, so nothing remaining either. */
  total_visits: number | null
  completed_in_plan: number
  last_appointment_at: string
  due_date: string
  days_overdue: number
}

const emit = defineEmits<{ count: [number] }>()
const supabase = useSupabaseClient()
const t = useT()

const rows = ref<AlertRow[]>([])
const loading = ref(true)
// A failed read is said, with a way to try again, and never passes for
// "no plans behind schedule".
const loadError = ref(false)
const messagingPatientId = ref<string | null>(null)

// Silent after a message goes out: the list is already on screen.
async function load(opts: { silent?: boolean } = {}) {
  if (!opts.silent) loading.value = true
  const { data, error } = await supabase.from('care_plan_continuity_alerts').select('*').order('days_overdue', { ascending: false })
  loadError.value = !!error
  if (error) console.error('[recalls] late plans load error', error)
  else {
    rows.value = (data as AlertRow[] | null) ?? []
    emit('count', rows.value.length)
  }
  loading.value = false
}
onMounted(() => load())

function patientName(row: AlertRow) {
  return fullNameOf(row)
}
function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' })
}
function progressText(row: AlertRow) {
  return row.total_visits === null ? t(`${row.completed_in_plan} · no end`, `${row.completed_in_plan} · sin fin`) : t(`${row.completed_in_plan} of ${row.total_visits}`, `${row.completed_in_plan} de ${row.total_visits}`)
}
function progressPct(row: AlertRow) {
  return row.total_visits ? Math.min(100, Math.round((row.completed_in_plan / row.total_visits) * 100)) : 0
}
const messagingRow = computed(() => rows.value.find((r) => r.patient_id === messagingPatientId.value) ?? null)
function onSent() {
  messagingPatientId.value = null
  load({ silent: true })
}

const ICON_BTN = 'inline-flex h-9 w-9 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11 touch:w-11'
</script>

<template>
  <section data-cy="late-plans">
    <p class="mb-3 text-[12.5px] text-ink-muted">
      {{
        t(
          "Patients on an active care plan whose next visit is overdue by the plan's own cadence, with no future appointment booked.",
          'Pacientes con un plan de cuidados activo cuya próxima visita está retrasada según la cadencia del propio plan, sin ninguna cita futura reservada.',
        )
      }}
    </p>

    <p v-if="!loading && loadError" class="flex flex-wrap items-center gap-2 py-3 text-[13px] text-ink-900" role="alert" data-cy="late-plans-load-error">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="shrink-0 text-ink-900"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      {{ t(`Couldn't load the plans. Nothing has been changed.`, 'No se han podido cargar los planes. No se ha cambiado nada.') }}
      <button type="button" class="underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" @click="load()">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <p v-else-if="!loading && rows.length === 0" class="py-3 text-[13px] text-ink-muted" data-cy="late-plans-empty">{{ t('No care plans behind schedule', 'Ningún plan de cuidados retrasado') }}</p>
    <div v-else class="overflow-x-auto">
      <table class="w-full min-w-[720px] text-[13px]">
        <thead class="text-left text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">
          <tr class="border-b border-line">
            <th class="px-3 pb-2.5 font-medium">{{ t('Patient', 'Paciente') }}</th>
            <th class="w-[170px] px-3 pb-2.5 font-medium">{{ t('Progress', 'Progreso') }}</th>
            <th class="w-[130px] px-3 pb-2.5 font-medium">{{ t('Last visit', 'Última visita') }}</th>
            <th class="w-[130px] px-3 pb-2.5 font-medium">{{ t('Due', 'Vencía') }}</th>
            <th class="w-[110px] px-3 pb-2.5 font-medium">{{ t('Overdue by', 'Retraso') }}</th>
            <th class="w-[96px] px-3 pb-2.5"><span class="sr-only">{{ t('Actions', 'Acciones') }}</span></th>
          </tr>
        </thead>
        <tbody>
          <template v-if="loading">
            <tr v-for="i in 3" :key="i" class="border-b border-line-row">
              <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-36 rounded-ctlSm" /></td>
              <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-24 rounded-ctlSm" /></td>
              <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-14 rounded-ctlSm" /></td>
              <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-14 rounded-ctlSm" /></td>
              <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-14 rounded-ctlSm" /></td>
              <td class="px-3 py-3" />
            </tr>
          </template>
          <tr v-for="row in loading ? [] : rows" :key="row.patient_id" class="border-b border-line-row" data-cy="late-plan-row">
            <td class="px-3 py-3">
              <NuxtLink :to="`/patients/${row.patient_id}`" class="text-[13.5px] text-ink-900 hover:underline"><span class="pii">{{ patientName(row) }}</span></NuxtLink>
              <p class="mt-0.5 text-[12px] text-ink-muted">{{ [row.care_plan_name, carePlanCadenceLabel(row, t)].filter(Boolean).join(' · ') }}</p>
            </td>
            <td class="px-3 py-3">
              <div class="flex items-center gap-2.5">
                <span v-if="row.total_visits" aria-hidden="true" class="relative h-[3px] w-[70px] rounded-full bg-line">
                  <span class="absolute inset-y-0 left-0 rounded-full bg-ink-900" :style="{ width: `${progressPct(row)}%` }" />
                </span>
                <span class="tabular-nums text-ink-700">{{ progressText(row) }}</span>
              </div>
            </td>
            <td class="px-3 py-3 tabular-nums text-ink-700">{{ formatDate(row.last_appointment_at) }}</td>
            <td class="px-3 py-3 tabular-nums text-ink-700">{{ formatDate(row.due_date) }}</td>
            <td class="whitespace-nowrap px-3 py-3 font-medium tabular-nums text-ink-900">{{ row.days_overdue }} {{ t('days', 'días') }}</td>
            <td class="whitespace-nowrap px-3 py-3 text-right">
              <button type="button" :class="ICON_BTN" data-cy="care-plan-alert-message" :aria-label="t('Send a message', 'Enviar un mensaje')" :data-tip="t('Send a message', 'Enviar un mensaje')" @click="messagingPatientId = row.patient_id">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4"><path d="M2.5 3.5h11v7.5H6.5L3.5 13.5V11h-1z" /></svg>
              </button>
              <NuxtLink :to="`/calendar?patient=${row.patient_id}&repeat=plan`" :class="ICON_BTN" data-cy="late-plan-book" :aria-label="t('Book at their frequency', 'Reservar con su frecuencia')" :data-tip="t('Book at their frequency', 'Reservar con su frecuencia')">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true" class="h-4 w-4"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" /></svg>
              </NuxtLink>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <SendWhatsAppModal
      v-if="messagingRow"
      :patient-id="messagingRow.patient_id"
      :patient-first-name="messagingRow.first_name"
      :patient-preferred-language="messagingRow.preferred_language ?? undefined"
      @close="messagingPatientId = null"
      @sent="onSent"
    />
  </section>
</template>
