<script setup lang="ts">
import { parseEurosToCents } from '../../utils/appointmentTypes'
import { cleanTiers, EMPTY_PAY_PLAN, type PayPlan, type PayTierMode } from '../../utils/payPlan'
import { cleanBrackets, type SessionBracket } from '../../utils/sessionBrackets'
import { savePayPlan } from '../../composables/usePayMonth'
import { clinicToday } from '../../utils/clinicClock'

// One person's pay plan (pay_plans), from Reports > Commissions and their
// file. What most people are paid by -- the sessions they do, at one % or in
// brackets -- is always there; every other part shows only once it is used,
// and is added from «Añadir concepto». Owners only (RLS).
const props = defineProps<{ teamMemberId: string; name: string; plan: PayPlan | null; /** The month it applies from, YYYY-MM; the current one without it. */ month?: string }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()

const euros = (cents: number) => (cents ? formatMoneyPlain(cents) : '')
const pctText = (n: number | null) => (n ? String(n).replace('.', ',') : '')
const month = props.month ?? clinicToday().slice(0, 7)
const monthName = computed(() => new Date(`${month}-15T12:00:00Z`).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { month: 'long', year: 'numeric', timeZone: 'UTC' }))

const start = props.plan ?? { ...EMPTY_PAY_PLAN, irpf_pct: store.collaborators.enabled ? store.collaborators.irpfPct || null : null }

// -- The sessions they do ------------------------------------------------------
interface Row { scope: SessionBracket['scope']; from: string; pct: string }
const sessionsPct = ref(pctText(start.sessions_pct))
const rows = ref<Row[]>([...start.session_brackets].sort((a, b) => a.from_cents - b.from_cents).map((b) => ({ scope: b.scope, from: euros(b.from_cents), pct: pctText(b.pct) || '0' })))
const byBrackets = ref(rows.value.length > 0)
// Their own patients are a thing only where the clinic works with
// collaborators; a plan that already tells them apart always shows it.
const ownAvailable = computed(() => store.collaborators.enabled || start.own_pct !== null)
const ownApart = ref(start.own_pct !== null)
const ownPct = ref(start.own_pct === null ? '' : pctText(start.own_pct) || '0')
const ownRows = ref<Row[]>([...start.own_brackets].sort((a, b) => a.from_cents - b.from_cents).map((b) => ({ scope: 'centro', from: euros(b.from_cents), pct: pctText(b.pct) || '0' })))
const ownByBrackets = ref(ownRows.value.length > 0)

function setBrackets(on: boolean) {
  byBrackets.value = on
  if (on && !rows.value.length) rows.value.push({ scope: 'centro', from: '', pct: '' })
}
function setOwnBrackets(on: boolean) {
  ownByBrackets.value = on
  if (on && !ownRows.value.length) ownRows.value.push({ scope: 'centro', from: '', pct: '' })
}
function removeRow(list: Row[], i: number) {
  list.splice(i, 1)
  if (!rows.value.length) byBrackets.value = false
  if (!ownRows.value.length) ownByBrackets.value = false
}

// -- Everything else ------------------------------------------------------------
type Concept = 'base' | 'payments' | 'visit' | 'new_patient' | 'sales' | 'irpf'
const base = ref(euros(start.base_cents))
const paymentsPct = ref(pctText(start.payments_pct))
const visit = ref(euros(start.visit_cents))
const mode = ref<PayTierMode>(start.tier_mode)
const tiers = ref(cleanTiers(start.tiers).map((x) => ({ from: String(x.from), amount: euros(x.cents) })))
const newPatient = ref(euros(start.new_patient_cents))
const salesPct = ref(pctText(start.sales_pct))
const irpfPct = ref(pctText(start.irpf_pct))
const used = ref(new Set<Concept>([
  ...(start.base_cents ? ['base' as const] : []),
  ...(start.payments_pct ? ['payments' as const] : []),
  ...(start.visit_cents || start.tiers.length ? ['visit' as const] : []),
  ...(start.new_patient_cents ? ['new_patient' as const] : []),
  ...(start.sales_pct ? ['sales' as const] : []),
  ...(start.irpf_pct ? ['irpf' as const] : []),
]))
const CONCEPTS = computed<{ key: Concept; label: string }[]>(() => [
  { key: 'base', label: t('Fixed per month', 'Fijo al mes') },
  { key: 'payments', label: t('% of the payments', '% de los cobros') },
  { key: 'visit', label: t('Amount per visit', 'Importe por visita') },
  { key: 'new_patient', label: t('Bonus per new patient', 'Plus por paciente nuevo') },
  { key: 'sales', label: t('% of bonos and memberships they sell', '% de bonos y membresías que vende') },
  { key: 'irpf', label: t('Income tax withholding (IRPF)', 'Retención de IRPF') },
])
const adding = ref(false)
const left = computed(() => CONCEPTS.value.filter((c) => !used.value.has(c.key)))
function add(key: Concept) {
  used.value = new Set([...used.value, key])
  if (key === 'irpf' && !irpfPct.value) irpfPct.value = pctText(store.collaborators.irpfPct)
  adding.value = false
}
function drop(key: Concept) {
  const next = new Set(used.value)
  next.delete(key)
  used.value = next
}

const saving = ref(false)
const error = ref('')
const formId = useId()
// Something changed: a click outside no longer throws it away.
const typed = computed(() => JSON.stringify([sessionsPct.value, byBrackets.value, rows.value, ownApart.value, ownPct.value, ownByBrackets.value, ownRows.value, [...used.value], base.value, paymentsPct.value, visit.value, mode.value, tiers.value, newPatient.value, salesPct.value, irpfPct.value]))
const opened = typed.value

const MODES = computed<{ value: PayTierMode; label: string; hint: string }[]>(() => [
  { value: 'reached', label: t('All visits at the tier reached', 'Todas las visitas al tramo alcanzado'), hint: t('35 visits with a tier from 30: all 35 at that rate.', '35 visitas con un tramo desde 30: las 35 a ese importe.') },
  { value: 'band', label: t('Each band at its own rate', 'Cada tramo a su importe'), hint: t('Like tax brackets: visits 20–29 at one rate, 30 onwards at the next.', 'Como el IRPF: de la 20 a la 29 a un importe, desde la 30 al siguiente.') },
  { value: 'bonus', label: t('A bonus for each tier reached', 'Un plus por cada tramo alcanzado'), hint: t('The per-visit amount for every visit, plus the tier’s amount once.', 'El importe por visita en todas, más el del tramo una vez.') },
])

function pctValue(v: string): number | null {
  if (!v.trim()) return 0
  const n = Number(v.replace(',', '.'))
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null
}
function cents(v: string): number | null {
  if (!v.trim()) return 0
  const c = parseEurosToCents(v)
  return c === null || Number.isNaN(c) || c < 0 ? null : c
}
/** The brackets typed, or null when one of them is not an amount and a %. */
function brackets(list: Row[]): SessionBracket[] | null {
  const out = list.map((r) => ({ scope: r.scope, from_cents: cents(r.from), pct: r.pct.trim() ? pctValue(r.pct) : null }))
  if (out.some((b) => !b.from_cents || b.pct === null)) return null
  if (new Set(out.map((b) => `${b.scope}:${b.from_cents}`)).size < out.length) return null
  return out as SessionBracket[]
}

async function save() {
  if (saving.value) return
  error.value = ''
  const on = (key: Concept) => used.value.has(key)
  // Without their own patients apart there is one kind of patient, so one kind of bracket.
  const list = byBrackets.value ? brackets(rows.value.map((r) => ({ ...r, scope: ownApart.value ? r.scope : 'centro' }))) : []
  const ownList = ownApart.value && ownByBrackets.value ? brackets(ownRows.value) : []
  const plan = {
    base_cents: on('base') ? cents(base.value) : 0,
    payments_pct: on('payments') ? pctValue(paymentsPct.value) : 0,
    sessions_pct: pctValue(sessionsPct.value),
    visit_cents: on('visit') ? cents(visit.value) : 0,
    new_patient_cents: on('new_patient') ? cents(newPatient.value) : 0,
    sales_pct: on('sales') ? pctValue(salesPct.value) : 0,
  }
  const own = ownApart.value ? pctValue(ownPct.value) : 0
  const irpf = on('irpf') ? pctValue(irpfPct.value) : 0
  const tierRows = on('visit') ? tiers.value.map((x) => ({ from: Math.round(Number(x.from)), cents: cents(x.amount) })) : []
  if (!list || !ownList) {
    error.value = t('Check the brackets: each one needs an amount above 0 and a percentage, and no two can start at the same amount.', 'Revisa los tramos: cada uno necesita un importe mayor que 0 y un porcentaje, y no puede haber dos que empiecen en el mismo importe.')
    return
  }
  if (own === null || irpf === null || Object.values(plan).some((v) => v === null) || tierRows.some((x) => !Number.isFinite(x.from) || x.from < 1 || x.cents === null)) {
    error.value = t('Check the amounts: euros and percentages from 0 to 100, and tiers from 1 visit.', 'Revisa los importes: euros y porcentajes de 0 a 100, y tramos desde 1 visita.')
    return
  }
  saving.value = true
  const failed = await savePayPlan(supabase, props.teamMemberId, month, {
    ...(plan as Record<keyof typeof plan, number>),
    tier_mode: mode.value,
    // Plain objects, which is all a jsonb column holds.
    tiers: cleanTiers(tierRows as { from: number; cents: number }[]).map((x) => ({ from: x.from, cents: x.cents })),
    session_brackets: [...cleanBrackets(list.filter((b) => b.scope === 'centro')), ...cleanBrackets(list.filter((b) => b.scope === 'all'))],
    own_pct: ownApart.value ? own : null,
    own_brackets: cleanBrackets(ownList.map((b) => ({ from_cents: b.from_cents, pct: b.pct }))),
    irpf_pct: irpf || null,
  })
  saving.value = false
  if (failed) {
    error.value = t('Could not save. Try again.', 'No se ha podido guardar. Inténtalo de nuevo.')
    return
  }
  emit('saved')
}

const line = 'flex min-h-[44px] flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[14px] text-ink-900'
const heading = 'text-[15px] font-semibold text-ink-900'
const th = 'py-2 pr-3 text-left text-[13px] font-normal text-ink-muted'
const seg = 'h-9 rounded-ctlSm px-3.5 text-[13.5px]'
</script>

<template>
  <UiModal :title="t(`Pay for ${name}`, `Retribución de ${name}`)" size="lg" :busy="saving" :keep-on-backdrop="typed !== opened" cy="pay-plan-editor" @close="emit('close')">
    <form :id="formId" @submit.prevent="save">
      <p class="text-[13.5px] text-ink-muted" data-cy="pay-from">{{ t(`Applies from ${monthName}.`, `Se aplica desde ${monthName}.`) }}</p>

      <section class="mt-5" aria-labelledby="pay-sessions-h">
        <h3 id="pay-sessions-h" class="flex items-center gap-1" :class="heading">
          {{ t('Sessions performed', 'Sesiones realizadas') }}
          <UiInfoTip :text="t('Each visit counts at its price, or at its share of the bono it used. Each bracket pays only its part, never backwards. “Clinic and own” adds up everything in the month.', 'Cada visita cuenta a su precio, o a la parte de su bono. Cada tramo paga solo su parte, nunca hacia atrás. «Centro y propios» suma todo lo del mes.')" />
        </h3>
        <div class="mt-1" :class="line">
          <span>{{ ownApart ? t('Clinic patients', 'Pacientes del centro') : t('All patients', 'Todos los pacientes') }}</span>
          <div class="inline-flex gap-1 rounded-ctl border border-line p-[3px]" role="group" :aria-label="t('How they are paid', 'Cómo se paga')">
            <button type="button" :aria-pressed="!byBrackets" :class="[seg, !byBrackets ? 'bg-ink-900 text-surface' : 'text-ink-700 hover:bg-surface-subtle']" data-cy="pay-sessions-flat" @click="setBrackets(false)">{{ t('One %', '% fijo') }}</button>
            <button type="button" :aria-pressed="byBrackets" :class="[seg, byBrackets ? 'bg-ink-900 text-surface' : 'text-ink-700 hover:bg-surface-subtle']" data-cy="pay-sessions-brackets" @click="setBrackets(true)">{{ t('In brackets', 'Por tramos') }}</button>
          </div>
        </div>
        <label v-if="!byBrackets" :class="line">
          {{ t('Pays (%)', 'Cobra (%)') }}
          <UiInput v-model="sessionsPct" inputmode="decimal" class="w-[100px] tabular-nums" data-cy="pay-sessions-pct" />
        </label>
        <template v-else>
          <table class="w-full">
            <thead>
              <tr class="border-b border-line">
                <th v-if="ownApart" scope="col" :class="th">{{ t('What counts', 'Qué cuenta') }}</th>
                <th scope="col" :class="th">{{ withCurrencySymbol(t('From (€)', 'Desde (€)')) }}</th>
                <th scope="col" :class="th">{{ t('Pays (%)', 'Cobra (%)') }}</th>
                <th scope="col"><span class="sr-only">{{ t('Remove', 'Quitar') }}</span></th>
              </tr>
            </thead>
            <tbody>
              <tr class="border-b border-line-row">
                <td v-if="ownApart" class="py-2.5 pr-3 text-[14px] text-ink-900">{{ t('Clinic', 'Centro') }}</td>
                <td class="py-2.5 pr-3 text-[14px] tabular-nums text-ink-900">0</td>
                <td class="py-2.5 pr-3"><UiInput v-model="sessionsPct" inputmode="decimal" class="w-[76px] tabular-nums" :aria-label="t('Percentage of the first bracket', 'Porcentaje del primer tramo')" data-cy="pay-sessions-pct" /></td>
                <td />
              </tr>
              <tr v-for="(row, i) in rows" :key="i" class="border-b border-line-row" data-cy="pay-bracket">
                <td v-if="ownApart" class="py-2.5 pr-3">
                  <UiSelect v-model="row.scope" class="w-full max-w-[190px]" :aria-label="t('What counts', 'Qué cuenta')" data-cy="pay-bracket-scope">
                    <option value="centro">{{ t('Clinic', 'Centro') }}</option>
                    <option value="all">{{ t('Clinic and own', 'Centro y propios') }}</option>
                  </UiSelect>
                </td>
                <td class="py-2.5 pr-3"><UiInput v-model="row.from" inputmode="decimal" class="w-[100px] tabular-nums" :aria-label="withCurrencySymbol(t('From (€)', 'Desde (€)'))" data-cy="pay-bracket-from" /></td>
                <td class="py-2.5 pr-3"><UiInput v-model="row.pct" inputmode="decimal" class="w-[76px] tabular-nums" :aria-label="t('Pays (%)', 'Cobra (%)')" data-cy="pay-bracket-pct" /></td>
                <td class="py-2.5 text-right"><UiBtn variant="link" @click="removeRow(rows, i)">{{ t('Remove', 'Quitar') }}</UiBtn></td>
              </tr>
            </tbody>
          </table>
          <UiBtn variant="link" class="mt-3" data-cy="pay-bracket-add" @click="rows.push({ scope: 'centro', from: '', pct: '' })">{{ t('+ Add a bracket', '+ Añadir tramo') }}</UiBtn>
        </template>

        <div v-if="ownAvailable" class="mt-2 border-t border-line-row pt-1" :class="line">
          <span id="pay-own-apart" class="flex items-center gap-1">{{ t('Pays differently for their own patients', 'Paga distinto por los pacientes propios') }}<UiInfoTip :text="t('Off: every patient counts the same.', 'Si está apagado, todos los pacientes cuentan igual.')" /></span>
          <UiSwitch v-model="ownApart" tone="ink" size="lg" aria-labelledby="pay-own-apart" data-cy="pay-own-switch" />
        </div>
        <template v-if="ownApart">
          <div :class="line">
            <span>{{ t('Own patients', 'Pacientes propios') }}</span>
            <div class="inline-flex gap-1 rounded-ctl border border-line p-[3px]" role="group" :aria-label="t('How they are paid', 'Cómo se paga')">
              <button type="button" :aria-pressed="!ownByBrackets" :class="[seg, !ownByBrackets ? 'bg-ink-900 text-surface' : 'text-ink-700 hover:bg-surface-subtle']" @click="setOwnBrackets(false)">{{ t('One %', '% fijo') }}</button>
              <button type="button" :aria-pressed="ownByBrackets" :class="[seg, ownByBrackets ? 'bg-ink-900 text-surface' : 'text-ink-700 hover:bg-surface-subtle']" data-cy="pay-own-brackets" @click="setOwnBrackets(true)">{{ t('In brackets', 'Por tramos') }}</button>
            </div>
          </div>
          <label :class="line">
            {{ ownByBrackets ? t('Pays from the first euro (%)', 'Cobra desde el primer euro (%)') : t('Pays (%)', 'Cobra (%)') }}
            <UiInput v-model="ownPct" inputmode="decimal" class="w-[100px] tabular-nums" data-cy="pay-own-pct" />
          </label>
          <template v-if="ownByBrackets">
            <div v-for="(row, i) in ownRows" :key="i" class="flex flex-wrap items-center gap-3 border-t border-line-row py-2.5 text-[14px] text-ink-900" data-cy="pay-own-bracket">
              <label class="flex items-center gap-2">{{ withCurrencySymbol(t('From (€)', 'Desde (€)')) }}<UiInput v-model="row.from" inputmode="decimal" class="w-[100px] tabular-nums" /></label>
              <label class="flex items-center gap-2">{{ t('Pays (%)', 'Cobra (%)') }}<UiInput v-model="row.pct" inputmode="decimal" class="w-[76px] tabular-nums" /></label>
              <UiBtn variant="link" class="ml-auto" @click="removeRow(ownRows, i)">{{ t('Remove', 'Quitar') }}</UiBtn>
            </div>
            <UiBtn variant="link" class="mt-1" @click="ownRows.push({ scope: 'centro', from: '', pct: '' })">{{ t('+ Add a bracket', '+ Añadir tramo') }}</UiBtn>
          </template>
        </template>
      </section>

      <template v-for="c in CONCEPTS" :key="c.key">
        <section v-if="used.has(c.key)" class="mt-4 border-t border-line pt-4" :data-cy="`pay-concept-${c.key}`">
          <div class="flex items-baseline justify-between gap-4">
            <h3 :class="heading">{{ c.label }}</h3>
            <UiBtn variant="link" :aria-label="t(`Remove ${c.label}`, `Quitar ${c.label}`)" @click="drop(c.key)">{{ t('Remove', 'Quitar') }}</UiBtn>
          </div>
          <label v-if="c.key === 'base'" :class="line">{{ withCurrencySymbol(t('Each month (€)', 'Cada mes (€)')) }}<UiInput v-model="base" inputmode="decimal" class="w-[120px] tabular-nums" data-cy="pay-base" /></label>
          <label v-else-if="c.key === 'payments'" :class="line">{{ t('Of their visits and patients (%)', 'De sus visitas y pacientes (%)') }}<UiInput v-model="paymentsPct" inputmode="decimal" class="w-[100px] tabular-nums" data-cy="pay-payments-pct" /></label>
          <label v-else-if="c.key === 'new_patient'" :class="line">{{ withCurrencySymbol(t('Each one (€)', 'Cada uno (€)')) }}<UiInput v-model="newPatient" inputmode="decimal" class="w-[120px] tabular-nums" data-cy="pay-new-patient" /></label>
          <label v-else-if="c.key === 'sales'" :class="line">{{ t('Of what they sell (%)', 'De lo que vende (%)') }}<UiInput v-model="salesPct" inputmode="decimal" class="w-[100px] tabular-nums" data-cy="pay-sales-pct" /></label>
          <label v-else-if="c.key === 'irpf'" :class="line">{{ t('On their invoice (%)', 'En su factura (%)') }}<UiInput v-model="irpfPct" inputmode="decimal" class="w-[100px] tabular-nums" data-cy="pay-irpf-pct" /></label>
          <template v-else>
            <label :class="line">{{ withCurrencySymbol(t('Per attended visit (€)', 'Por visita realizada (€)')) }}<UiInput v-model="visit" inputmode="decimal" class="w-[120px] tabular-nums" data-cy="pay-visit" /></label>
            <div v-for="(tier, i) in tiers" :key="i" class="flex flex-wrap items-center gap-2 border-t border-line-row py-2.5 text-[14px] text-ink-900" data-cy="pay-tier">
              <span>{{ t('From', 'Desde') }}</span>
              <UiInput v-model="tier.from" inputmode="numeric" class="w-16 !px-2 tabular-nums" :aria-label="t('From visits', 'Desde visitas')" data-cy="pay-tier-from" />
              <span>{{ t('visits:', 'visitas:') }}</span>
              <UiInput v-model="tier.amount" inputmode="decimal" class="w-24 tabular-nums" :aria-label="withCurrencySymbol(t('Amount (€)', 'Importe (€)'))" data-cy="pay-tier-amount" />
              <span>{{ currencySymbol() }}</span>
              <UiBtn variant="link" class="ml-auto" @click="tiers.splice(i, 1)">{{ t('Remove', 'Quitar') }}</UiBtn>
            </div>
            <UiBtn variant="link" class="mt-1" data-cy="pay-tier-add" @click="tiers.push({ from: '', amount: '' })">{{ t('+ Add a tier by visits', '+ Añadir tramo por visitas') }}</UiBtn>
            <div v-if="tiers.length" class="mt-3 flex flex-col gap-2">
              <label v-for="m in MODES" :key="m.value" class="flex items-center gap-2 text-[14px] text-ink-700">
                <input v-model="mode" type="radio" :value="m.value" class="accent-ink-900" :data-cy="`pay-mode-${m.value}`" />
                {{ m.label }}<UiInfoTip :text="m.hint" />
              </label>
            </div>
          </template>
        </section>
      </template>

      <div v-if="left.length" class="relative mt-4 border-t border-line pt-4">
        <UiBtn variant="link" :aria-expanded="adding" aria-haspopup="menu" data-cy="pay-add-concept" @click="adding = !adding" @keydown.escape.stop="adding = false">{{ t('+ Add a part', '+ Añadir concepto') }}</UiBtn>
        <div v-if="adding" class="mt-2 flex w-full max-w-[340px] flex-col rounded-card border border-line bg-surface p-1.5 shadow-popover" role="menu" data-cy="pay-concept-menu" @keydown.escape.stop="adding = false">
          <UiMenuItem v-for="c in left" :key="c.key" :data-cy="`pay-add-${c.key}`" @select="add(c.key)">{{ c.label }}</UiMenuItem>
        </div>
      </div>

      <p v-if="error" role="alert" class="mt-3 text-[13px] text-danger-text" data-cy="pay-error">{{ error }}</p>
    </form>

    <template #footer>
      <UiBtn :disabled="saving" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn type="submit" :form="formId" variant="primary" :loading="saving" data-cy="pay-save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
    </template>
  </UiModal>
</template>
