<script setup lang="ts">
import { monthResult, type CollabPerson } from '../../utils/collabMonth'
import { parseEurosToCents } from '../../utils/appointmentTypes'
import type { CollabMonthData } from '../../composables/useCollabMonth'

// «Cuentas del mes»: what the owner can take out and what to move apart
// first. Web and app; the app leaves out the two tables, as drawn.
const props = defineProps<{ data: CollabMonthData; compact?: boolean }>()
const { t, labelFor, plain, minus, pct, monthName, personName } = useCollabText()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()

const row = ref<{ fixed_costs_cents: number | null; set_aside_at: string | null } | null>(null)
const ready = ref(false)
const typed = ref('')
const asText = (c: number | null) => (c === null ? '' : (c / 100).toFixed(2).replace('.', t('.', ',')))
async function load() {
  ready.value = false
  const { data, error } = await supabase.from('month_accounts').select('fixed_costs_cents, set_aside_at').eq('account_id', store.accountId!).eq('month', `${props.data.month}-01`).maybeSingle()
  // Unread costs would show a profit that is too high: said, and not editable.
  if (error) showToast(t('Could not load the fixed costs.', 'No se han podido cargar los gastos fijos.'), 'error')
  row.value = data ?? { fixed_costs_cents: null, set_aside_at: null }
  typed.value = asText(row.value.fixed_costs_cents)
  ready.value = !error
}
watch(() => props.data.month, load, { immediate: true })
async function save(patch: Partial<NonNullable<typeof row.value>>) {
  const next = { ...row.value!, ...patch }
  const { error } = await supabase.from('month_accounts').upsert({ account_id: store.accountId!, month: `${props.data.month}-01`, ...next, updated_at: new Date().toISOString() })
  if (error) {
    showToast(t('Could not save. Try again.', 'No se ha podido guardar. Inténtalo de nuevo.'), 'error')
    return
  }
  row.value = next
}
const wrong = ref(false)
function saveCosts() {
  const text = typed.value.trim()
  const cents = text ? parseEurosToCents(text) : null
  wrong.value = !!text && (cents === null || !Number.isFinite(cents) || cents < 0)
  if (wrong.value) return
  typed.value = asText(cents)
  if (cents !== row.value?.fixed_costs_cents) save({ fixed_costs_cents: cents })
}
const r = computed(() => monthResult({ people: props.data.people, reserve: props.data.reserve!, provisionPct: props.data.provisionPct }, row.value?.fixed_costs_cents ?? null))
const people = computed(() => props.data.people.filter((p) => p.visits || p.activityCents || p.collectedCents || p.commissionCents))
const sum = (of: (p: CollabPerson) => number) => people.value.reduce((s, p) => s + of(p), 0)
const methods = computed(() => [...new Set(people.value.flatMap((p) => Object.keys(p.byMethod).filter((m) => p.byMethod[m])))].sort((a, b) => sum((p) => p.byMethod[b] ?? 0) - sum((p) => p.byMethod[a] ?? 0)))
</script>

<template>
  <div data-cy="month-accounts" :data-saved="ready ? 'true' : undefined">
    <div class="border-b border-line-divider pb-7" data-pdf-block>
      <p class="text-[14px] text-ink-muted">{{ t('You can take out', 'Puedes retirar') }}</p>
      <p class="mt-1 text-[36px] font-semibold tabular-nums tracking-tightTitle text-ink-900 sm:text-[44px]" data-cy="accounts-withdrawable">{{ formatMoney(Math.max(0, r.withdrawableCents)) }}</p>
      <p class="mt-1.5 max-w-[680px] text-[13px] leading-normal text-ink-muted">{{ r.withdrawableCents < 0 ? t(`This month does not cover its costs: ${formatMoney(-r.withdrawableCents)} short.`, `Este mes no cubre sus gastos: faltan ${formatMoney(-r.withdrawableCents)}.`) : t(`Of the ${formatMoney(r.collectedCents)} collected in ${monthName(data.month)}, with the collaborators, the costs and what has to be set aside already taken off.`, `De los ${formatMoney(r.collectedCents)} cobrados en ${monthName(data.month)}, ya descontados los colaboradores, los gastos y lo que hay que apartar.`) }}</p>
    </div>
    <div class="flex flex-wrap gap-x-14 gap-y-2">
      <section class="min-w-0 flex-1 basis-[320px]" data-pdf-block>
        <h2 class="mb-1 mt-8 text-[15px] font-semibold text-ink-900">{{ t('How it comes out', 'Cómo se llega') }}</h2>
        <CollabRow :label="t('Everybody’s activity', 'Actividad de todos')" :value="formatMoney(r.activityCents)" cy="accounts-activity" />
        <CollabRow :label="t('Collaborators’ commissions', 'Comisiones de colaboradores')" :value="minus(r.commissionCents)" />
        <CollabRow :label="t('Result before costs', 'Resultado antes de gastos')" :value="formatMoney(r.beforeCostsCents)" strong />
        <CollabRow :label="t('Fixed costs of the month', 'Gastos fijos del mes')" :info="t('Type the total. Left empty, nothing is taken off.', 'Pon el total. Si lo dejas vacío, no se descuenta.')" :hint="wrong ? t('That is not an amount.', 'Eso no es un importe.') : undefined">
          <UiInput v-model="typed" inputmode="decimal" class="w-28 text-right tabular-nums" :disabled="!ready" :aria-label="t('Fixed costs of the month', 'Gastos fijos del mes')" :aria-invalid="wrong" data-cy="accounts-fixed" @blur="saveCosts" @keydown.enter="saveCosts" />
        </CollabRow>
        <CollabRow :label="t('Profit before tax', 'Beneficio antes de impuestos')" :value="formatMoney(r.profitCents)" strong cy="accounts-profit" />
        <CollabRow :label="t(`Tax provision, ${pct(r.provisionPct)}`, `Provisión de impuestos, ${pct(r.provisionPct)}`)" :value="minus(r.provisionCents)" />
        <CollabRow :label="t('You can take out', 'Puedes retirar')" :value="formatMoney(Math.max(0, r.withdrawableCents))" strong />
      </section>
      <section class="min-w-0 flex-1 basis-[300px]" data-pdf-block>
        <h2 class="mb-1 mt-8 text-[15px] font-semibold text-ink-900">{{ t('Set aside this month', 'Aparta este mes') }}</h2>
        <CollabRow :label="t('Bono reserve', 'Reserva de bonos')" :info="t('Paid for bonos less sessions done. Below zero, that much can come back from the reserve.', 'Cobrado por bonos menos sesiones hechas. Si sale negativo, ese importe puede volver de la reserva.')" :value="r.reserveMoveCents < 0 ? minus(-r.reserveMoveCents) : formatMoney(r.reserveMoveCents)" />
        <CollabRow :label="t('Tax withheld from collaborators', 'Retenciones de colaboradores')" :info="t('Paid to the tax office.', 'Se ingresan en Hacienda.')" :value="formatMoney(r.withholdingCents)" />
        <CollabRow :label="t('Tax provision', 'Provisión de impuestos')" :value="formatMoney(r.provisionCents)" />
        <CollabRow :label="r.setAsideCents < 0 ? t('Bring back from the other account', 'Recupera de la cuenta aparte') : t('Move to the other account', 'Pasa a la cuenta aparte')" :value="formatMoney(Math.abs(r.setAsideCents))" strong cy="accounts-aside" />
        <UiBtn class="mt-3" :disabled="!ready" data-pdf-skip data-cy="accounts-moved" @click="save({ set_aside_at: row?.set_aside_at ? null : new Date().toISOString() })">{{ row?.set_aside_at ? t('✓ Moved. Undo', '✓ Transferido. Deshacer') : t('Mark as moved', 'Marcar como transferido') }}</UiBtn>
      </section>
    </div>
    <template v-if="!compact">
      <h2 class="mb-1 mt-10 text-[15px] font-semibold text-ink-900">{{ t('By practitioner', 'Por profesional') }}</h2>
      <CollabTable
        :label="t('By practitioner', 'Por profesional')"
        cy="accounts-people"
        :head="[t('Person', 'Persona'), t('First visits', 'Primeras'), t('Follow-ups', 'Ajustes'), t('From bonos', 'De bono'), t('Activity', 'Actividad'), t('Commission', 'Comisión'), t('Stays in the clinic', 'Queda en el centro')]"
        :rows="people.map((p) => ({ key: p.id ?? '-', cells: [personName(data, p.id), String(p.firstVisits.count), String(p.otherVisits.count), String(p.bonoVisits.count), plain(p.activityCents), plain(p.commissionCents), plain(p.clinicCents)] }))"
        :total="[t('Total', 'Total'), String(sum((p) => p.firstVisits.count)), String(sum((p) => p.otherVisits.count)), String(sum((p) => p.bonoVisits.count)), plain(r.activityCents), plain(r.commissionCents), plain(r.beforeCostsCents)]"
      />
      <h2 class="mb-1 mt-10 text-[15px] font-semibold text-ink-900">{{ t('Collected, by method', 'Cobrado, por forma de pago') }}</h2>
      <CollabTable
        :label="t('Collected, by method', 'Cobrado, por forma de pago')"
        cy="accounts-methods"
        :head="[t('Person', 'Persona'), ...methods.map(labelFor), t('Total', 'Total')]"
        :rows="people.map((p) => ({ key: p.id ?? '-', cells: [personName(data, p.id), ...methods.map((m) => plain(p.byMethod[m] ?? 0)), plain(p.collectedCents)] }))"
        :total="[t('Total', 'Total'), ...methods.map((m) => plain(sum((p) => p.byMethod[m] ?? 0))), plain(r.collectedCents)]"
      />
    </template>
  </div>
</template>
