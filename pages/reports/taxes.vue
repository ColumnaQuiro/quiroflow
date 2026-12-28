<script setup lang="ts">
import { parseEurosToCents } from '~/utils/appointmentTypes'

// «Impuestos»: what was set aside each quarter, what was really paid (typed
// here), and what is left over once the yearly return is provided for.
const { t, monthName, capital, plain, pct } = useCollabText()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()
const year = ref(new Date().getFullYear())
const quarter = ref(Math.floor(new Date().getMonth() / 3) + 1)
const { months, loading, failed, load, years } = useCollabYear(year)

const keys = computed(() => [1, 2, 3].map((i) => `${year.value}-${String((quarter.value - 1) * 3 + i).padStart(2, '0')}`))
const mine = computed(() => months.value.filter((m) => keys.value.includes(m.month)))
const sum = (of: (r: (typeof months.value)[number]['result']) => number) => mine.value.reduce((s, m) => s + of(m.result), 0)
const aside = computed(() => sum((r) => r.provisionCents))
const rates = computed(() => [...new Set(mine.value.map((m) => m.result.provisionPct))])

const paid = ref('')
const reserve = ref('')
const kept = ref({ paid: '', reserve: '' })
const ready = ref(false)
const saving = ref(false)
const asText = (c: number | null | undefined) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', t('.', ',')))
let run = 0
async function loadTyped() {
  const mineRun = ++run
  ready.value = false
  const { data, error } = await supabase.from('quarter_taxes').select('paid_cents, annual_reserve_cents').eq('account_id', store.accountId!).eq('year', year.value).eq('quarter', quarter.value).maybeSingle()
  if (mineRun !== run) return
  if (error) {
    showToast(t('Could not load what you had saved.', 'No se ha podido cargar lo que tenías guardado.'), 'error')
    return
  }
  paid.value = asText(data?.paid_cents)
  reserve.value = asText(data?.annual_reserve_cents)
  kept.value = { paid: paid.value, reserve: reserve.value }
  ready.value = true
}
watch([year, quarter], loadTyped, { immediate: true })
const read = (s: string) => (s.trim() ? parseEurosToCents(s) : null)
const bad = (c: number | null) => c !== null && (!Number.isFinite(c) || c < 0)
const paidCents = computed(() => read(paid.value))
const reserveCents = computed(() => read(reserve.value))
const wrong = computed(() => bad(paidCents.value) || bad(reserveCents.value))
// Nothing is left over until what was paid is known.
const left = computed(() => (paidCents.value === null || bad(paidCents.value) ? null : aside.value - paidCents.value))
const extra = computed(() => (left.value === null || bad(reserveCents.value) ? null : left.value - (reserveCents.value ?? 0)))
const dirty = computed(() => paid.value !== kept.value.paid || reserve.value !== kept.value.reserve)
async function save() {
  if (wrong.value || saving.value) return
  saving.value = true
  const { error } = await supabase.from('quarter_taxes').upsert({ account_id: store.accountId!, year: year.value, quarter: quarter.value, paid_cents: paidCents.value, annual_reserve_cents: reserveCents.value, updated_at: new Date().toISOString() })
  saving.value = false
  if (error) showToast(t('Could not save. Try again.', 'No se ha podido guardar. Inténtalo de nuevo.'), 'error')
  else {
    kept.value = { paid: paid.value, reserve: reserve.value }
    showToast(t('Saved', 'Guardado'))
  }
}
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} ${t('and', 'y')} ${names.at(-1)}` : (names[0] ?? ''))
const TABS: [string, string][] = [['1st quarter', '1.er trimestre'], ['2nd', '2.º'], ['3rd', '3.º'], ['4th', '4.º']]
const out = (c: number) => plain(Math.max(0, c))
</script>

<template>
  <CollabFrame :title="t('Taxes', 'Impuestos')" :loading="loading" :failed="failed" cy="report-taxes" @retry="load">
    <template #actions>
      <UiSelect v-model.number="year" :aria-label="t('Year', 'Año')"><option v-for="y in years" :key="y" :value="y">{{ y }}</option></UiSelect>
      <UiBtn variant="primary" :disabled="!ready || !dirty || wrong" :loading="saving" data-cy="taxes-save" @click="save">{{ t('Save', 'Guardar') }}</UiBtn>
    </template>
    <div class="flex gap-6 border-b border-line-divider" role="group" :aria-label="t('Quarter', 'Trimestre')">
      <button v-for="(q, i) in TABS" :key="i" type="button" :aria-pressed="quarter === i + 1" class="-mb-px border-b-2 pb-2.5 text-[14px] outline-none focus-visible:shadow-focus touch:min-h-[44px]" :class="quarter === i + 1 ? 'border-brand font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'" :data-cy="`taxes-q${i + 1}`" @click="quarter = i + 1">{{ t(q[0], q[1]) }}</button>
    </div>
    <p v-if="!mine.length" class="mt-6 text-[14px] text-ink-muted">{{ t('This quarter has not started.', 'Este trimestre no ha empezado.') }}</p>
    <template v-else>
      <div class="flex flex-wrap gap-x-14 gap-y-2">
        <section class="min-w-0 flex-1 basis-[340px]">
          <h2 class="mb-1 mt-7 text-[15px] font-semibold text-ink-900">{{ t('Your tax', 'Tu impuesto') }}</h2>
          <CollabRow :label="t('Set aside in the quarter', 'Apartado en el trimestre')" :hint="capital(list(mine.map((m) => monthName(m.month))))" :value="formatMoney(aside)" cy="taxes-aside" />
          <CollabRow :label="t('Really paid', 'Pagado de verdad')" :info="t('You type it when you pay it.', 'Lo pones tú cuando lo pagues.')"><UiInput v-model="paid" inputmode="decimal" class="w-28 text-right tabular-nums" :disabled="!ready" :aria-invalid="bad(paidCents)" :aria-label="t('Really paid', 'Pagado de verdad')" data-cy="taxes-paid" /></CollabRow>
          <CollabRow :label="left !== null && left < 0 ? t('You are short', 'Te falta') : t('Left over', 'Te sobra')" :value="left === null ? '' : formatMoney(Math.abs(left))" strong cy="taxes-left" />
          <CollabRow :label="t('Keep for the yearly return', 'Guardar para la declaración anual')" :info="t('Ask your accountant how much.', 'Consúltalo con tu gestor.')"><UiInput v-model="reserve" inputmode="decimal" class="w-28 text-right tabular-nums" :disabled="!ready" :aria-invalid="bad(reserveCents)" :aria-label="t('Keep for the yearly return', 'Guardar para la declaración anual')" data-cy="taxes-reserve" /></CollabRow>
          <CollabRow :label="t('Extra you can take out', 'Extra que puedes retirar')" :value="extra === null ? '' : formatMoney(Math.max(0, extra))" strong cy="taxes-extra" />
          <p v-if="wrong" role="alert" class="text-[13px] text-danger-text">{{ t('One of the amounts is not an amount.', 'Uno de los importes no es un importe.') }}</p>
        </section>
        <section class="min-w-0 flex-1 basis-[300px]">
          <h2 class="mb-1 mt-7 text-[15px] font-semibold text-ink-900">{{ t('Tax withheld from collaborators', 'Retenciones de colaboradores') }}</h2>
          <CollabRow v-for="m in mine" :key="m.month" :label="capital(monthName(m.month))" :value="formatMoney(m.result.withholdingCents)" />
          <CollabRow :label="t('To pay to the tax office', 'A ingresar en Hacienda')" :value="formatMoney(sum((r) => r.withholdingCents))" strong cy="taxes-withheld" />
        </section>
      </div>
      <h2 class="mb-1 mt-10 text-[15px] font-semibold text-ink-900">{{ t('Month by month', 'Mes a mes') }}</h2>
      <CollabTable
        :label="t('Month by month', 'Mes a mes')"
        cy="taxes-months"
        :head="[t('Month', 'Mes'), t('Profit', 'Beneficio'), rates.length === 1 ? t(`Set aside, ${pct(rates[0]!)}`, `Apartado, ${pct(rates[0]!)}`) : t('Set aside', 'Apartado'), t('Can take out', 'Retirable')]"
        :rows="mine.map((m) => ({ key: m.month, cells: [capital(monthName(m.month)), plain(m.result.profitCents), plain(m.result.provisionCents), out(m.result.withdrawableCents)] }))"
        :total="[t('Total', 'Total'), plain(sum((r) => r.profitCents)), plain(aside), plain(sum((r) => Math.max(0, r.withdrawableCents)))]"
      />
    </template>
  </CollabFrame>
</template>
