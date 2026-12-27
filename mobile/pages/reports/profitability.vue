<script setup lang="ts">
// Rentabilidad por profesional, on the phone: the web's
// pages/reports/profitability.vue, from the same reads
// (composables/profitabilityData.ts) and the same sums
// (utils/staffProfitability.ts). Owners only, by the web's route rule and by
// the RLS on staff_monthly_costs and pay_plans. The seven-column table is a
// list of people with their margin; tapping one opens the rest of the
// figures and, for an employee, their cost to the clinic to type in.
import { loadProfitabilityMonth, saveStaffMonthlyCost, type ProfitabilityMonth } from '../../../composables/profitabilityData'
import { parseEurosToCents } from '../../../utils/appointmentTypes'
import { DEFAULT_CLINIC_TIMEZONE } from '../../../utils/clinicClock'
import { formatMoney } from '../../../utils/money'
import { employmentTypeLabel } from '../../../utils/staffContracts'
import { profitability } from '../../../utils/staffProfitability'
import { formatWorked } from '../../../utils/workday'

definePageMeta({ layout: 'practitioner' })

const PATH = '/reports/profitability'
const t = useT()
const supabase = useSupabaseClient()
const teamDir = useTeamDirectory()
const { canOpen, context } = useReportAccess()
const { timeZone } = useAccountTimeZone()

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const monthBack = (n: number) => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth() - n, 1)
}
// Last month by default: costs are known once a month has closed.
const month = ref(monthKey(monthBack(1)))
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const monthOptions = computed(() =>
  Array.from({ length: 24 }, (_unused, i) => {
    const key = monthKey(monthBack(i))
    const s = new Date(`${key}-15T12:00:00Z`).toLocaleDateString(locale.value, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    return { id: key, name: s.charAt(0).toUpperCase() + s.slice(1) }
  }),
)

const data = shallowRef<ProfitabilityMonth | null>(null)
const loading = ref(true)
const failed = ref(false)
let run = 0
async function load() {
  if (!context.value) return
  const mine = ++run
  loading.value = true
  failed.value = false
  let loaded: ProfitabilityMonth | null = null
  try {
    loaded = await loadProfitabilityMonth(supabase, context.value.accountId, month.value, timeZone.value || DEFAULT_CLINIC_TIMEZONE, { readMembers: () => teamDir.read('active') })
  } catch {
    // Said below: an empty month would read as "nobody brought anything in".
  }
  if (mine !== run) return
  failed.value = !loaded
  data.value = loaded
  loading.value = false
}
const allowed = computed(() => !!context.value && canOpen(PATH))
const included = computed(() => context.value?.hasStaffSection ?? false)
watch([allowed, month, timeZone], () => { if (allowed.value && included.value) load() }, { immediate: true })

const result = computed(() => (data.value ? profitability(data.value.input) : null))
const totals = computed(() => {
  const r = result.value
  if (!r) return { income: 0, cost: 0, margin: 0 }
  const income = r.practitioners.reduce((s, p) => s + p.incomeCents, 0)
  const cost = r.practitioners.reduce((s, p) => s + (p.costCents ?? 0), 0) + r.frontDesk.costCents
  return { income, cost, margin: income - cost }
})
const money = (c: number | null) => (c === null ? '—' : formatMoney(c)) // local-formatter-ok: formatMoney, plus a dash when there is no figure, as the web's report
const open = ref<string | null>(null)

// ---- the month's cost to the clinic, from the gestoría
const editing = ref<{ id: string; name: string } | null>(null)
const draft = ref('')
const saving = ref(false)
const saveError = ref('')
function startEdit(id: string, name: string) {
  const c = data.value?.costs.get(id)
  draft.value = c === undefined ? '' : (c / 100).toFixed(2).replace('.', ',')
  saveError.value = ''
  editing.value = { id, name }
}
async function save() {
  if (!editing.value || !context.value || saving.value) return
  const cents = draft.value.trim() ? parseEurosToCents(draft.value) : null
  if (draft.value.trim() && (cents === null || Number.isNaN(cents) || cents < 0)) {
    saveError.value = t('An amount in euros, like 2150,40.', 'Un importe en euros, como 2150,40.')
    return
  }
  saving.value = true
  const { error } = await saveStaffMonthlyCost(supabase, { accountId: context.value.accountId, teamMemberId: editing.value.id, month: month.value, cents })
  saving.value = false
  if (error) {
    saveError.value = error.message
    return
  }
  editing.value = null
  await load()
}
</script>

<template>
  <ReportScreen :title="t('Profitability', 'Rentabilidad')" :path="PATH" :description="t('What each practitioner brings in, beside what they cost', 'Lo que aporta cada profesional, frente a lo que cuesta')">
    <template v-if="included" #filters>
      <ReportSelect v-model="month" :options="monthOptions" :label="t('Month', 'Mes')" data-cy="profitability-month" />
    </template>
    <StaffPlanGate v-if="!included" />
    <template v-else>
    <p v-if="failed" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text" role="alert">
      {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
      <button type="button" class="ml-1 font-normal underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
      <div v-if="!failed" class="grid grid-cols-2 gap-3 md:grid-cols-3">
        <ReportsStat :label="t('Margin', 'Margen')" :loading="loading" class="col-span-2 md:col-span-1">
          <p class="tabular-nums text-[23px] font-semibold" :class="totals.margin < 0 ? 'text-danger-text' : 'text-ink-900'" data-cy="profitability-total-margin">{{ formatMoney(totals.margin) }}</p>
        </ReportsStat>
      <ReportsStat :label="t('Income', 'Ingresos')" :loading="loading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="profitability-total-income">{{ formatMoney(totals.income) }}</p>
      </ReportsStat>
      <ReportsStat :label="t('Cost', 'Coste')" :loading="loading">
        <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="profitability-total-cost">{{ formatMoney(totals.cost) }}</p>
      </ReportsStat>
      </div>
      <ReportsModule v-if="!failed" :title="t('By practitioner', 'Por profesional')" :loading="loading" skeleton="list" :rows="4">
        <p v-if="!result?.practitioners.length" class="py-4 text-center text-[13.5px] text-ink-faint">{{ t('No practitioners on the team.', 'No hay profesionales en el equipo.') }}</p>
        <ul v-else class="mt-1" data-cy="profitability-list">
          <li v-for="r in result.practitioners" :key="r.id" class="border-b border-line-divider last:border-b-0">
            <button type="button" class="flex min-h-[52px] w-full items-center gap-3 py-2.5 text-left active:bg-surface-subtle" :aria-expanded="open === r.id" data-cy="profitability-row" @click="open = open === r.id ? null : r.id">
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="truncate text-[14.5px] text-ink-900">{{ r.name }}</span>
                <span class="text-[12.5px] text-ink-muted">{{ t(`${formatMoney(r.incomeCents)} in · ${money(r.costCents)} cost`, `${formatMoney(r.incomeCents)} ingresados · ${money(r.costCents)} de coste`) }}<template v-if="r.costSource === 'estimated'"> ({{ t('estimated', 'estimado') }})</template></span>
              </span>
              <span class="flex shrink-0 flex-col items-end">
                <span class="tabular-nums text-[14.5px]" :class="(r.marginCents ?? 0) < 0 ? 'text-danger-text' : 'text-ink-900'">{{ money(r.marginCents) }}</span>
                <span v-if="r.marginShare !== null" class="text-[12px] text-ink-muted">{{ formatPercent(r.marginShare, 1) }}</span>
              </span>
              <AppChevron :dir="open === r.id ? 'down' : 'right'" :size="16" class="shrink-0 text-ink-faint" />
            </button>
            <div v-if="open === r.id" class="pb-3" data-cy="profitability-detail">
              <dl class="flex flex-col gap-1.5 text-[13px] text-ink-700">
                <div class="flex justify-between gap-4"><dt class="text-ink-muted">{{ t('Contract', 'Contrato') }}</dt><dd>{{ employmentTypeLabel(r.employmentType, t) }}</dd></div>
                <div class="flex justify-between gap-4"><dt class="text-ink-muted">{{ t('Visits', 'Visitas') }}</dt><dd class="tabular-nums">{{ r.visits }}</dd></div>
                <div class="flex justify-between gap-4"><dt class="text-ink-muted">{{ t('Income per visit', 'Ingresos por visita') }}</dt><dd class="tabular-nums">{{ money(r.incomePerVisitCents) }}</dd></div>
                <div class="flex justify-between gap-4"><dt class="text-ink-muted">{{ t('Cost per visit', 'Coste por visita') }}</dt><dd class="tabular-nums">{{ money(r.costPerVisitCents) }}</dd></div>
                <div class="flex justify-between gap-4"><dt class="text-ink-muted">{{ t('Income per hour', 'Ingresos por hora') }} ({{ formatWorked(r.minutesClocked) }})</dt><dd class="tabular-nums">{{ money(r.incomePerHourCents) }}</dd></div>
              </dl>
              <AppButton v-if="r.employmentType === 'employee'" class="mt-3 w-full" data-cy="profitability-cost-edit" @click="startEdit(r.id, r.name)">{{ data?.costs.has(r.id) ? t('Change cost', 'Cambiar coste') : t('Enter cost', 'Poner coste') }}</AppButton>
            </div>
          </li>
        </ul>
      </ReportsModule>
      <ReportsModule v-if="!failed && result?.frontDesk.people.length" :title="t('Front desk and others', 'Recepción y resto')" :loading="loading" skeleton="list" :rows="2">
        <ul class="mt-1" data-cy="profitability-front-desk">
          <li v-for="p in result.frontDesk.people" :key="p.id" class="flex min-h-[52px] items-center gap-3 border-b border-line-divider py-1.5 last:border-b-0">
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="truncate text-[14.5px] text-ink-900">{{ p.name }}</span>
              <span class="text-[12.5px] tabular-nums text-ink-muted">{{ money(p.costCents) }}<template v-if="p.costSource === 'estimated'"> ({{ t('estimated', 'estimado') }})</template></span>
            </span>
            <button type="button" class="min-h-11 shrink-0 px-1 text-[14px] text-ink-900 underline decoration-line-control underline-offset-4" @click="startEdit(p.id, p.name)">{{ data?.costs.has(p.id) ? t('Change cost', 'Cambiar coste') : t('Enter cost', 'Poner coste') }}</button>
          </li>
        </ul>
      </ReportsModule>
      <p class="px-1 text-[12.5px] leading-snug text-ink-muted">{{ t('Income is the payments received. Cost is what the gestoría gives for the month; without it, it is estimated from the pay plan and leaves out Social Security.', 'Los ingresos son los cobros recibidos. El coste es el que da la gestoría para el mes; sin él, se estima con la retribución y no incluye la Seguridad Social.') }}</p>
    </template>

    <Teleport to="body">
      <AppSheet v-if="editing" as="form" :width="420" :label="t('Cost to the clinic', 'Coste empresa')" cy="profitability-cost-sheet" @close="editing = null" @submit.prevent="save">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Cost to the clinic', 'Coste empresa') }}</p>
        <label class="flex flex-col gap-1.5 text-[13px] text-ink-muted">
          {{ editing.name }} · {{ monthOptions.find((m) => m.id === month)?.name }}
          <input v-model="draft" inputmode="decimal" placeholder="0,00" class="h-12 rounded-ctl border border-line-control bg-surface px-3 text-[17px] tabular-nums text-ink-900 focus:border-ink-500 focus:outline-none" data-cy="profitability-cost-input" />
        </label>
        <p class="text-[12.5px] text-ink-muted">{{ t('Leave it empty to go back to the estimate.', 'Déjalo vacío para volver a la estimación.') }}</p>
        <p v-if="saveError" role="alert" class="text-[13px] text-danger-text">{{ saveError }}</p>
        <AppButton type="submit" variant="primary" :disabled="saving" data-cy="profitability-cost-save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</AppButton>
      </AppSheet>
    </Teleport>
  </ReportScreen>
</template>
