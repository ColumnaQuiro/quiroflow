<script setup lang="ts">
import { formatEur } from '~/utils/billing'
import { parseEurosToCents } from '~/utils/appointmentTypes'
import { optionAmountsText, optionFirstCents, optionIsEven, optionTotalCents, readInstallmentOptions, writeInstallmentOptions, type InstallmentOption } from '~/utils/bonoInstallments'

// Bono templates. A sale copies the name, session count and price into
// package_purchases, so editing or removing a template here changes what is
// sold from now on and nothing already sold -- which is why editing is safe
// to offer at all.
//
// Besides its price (paid at once), a bono can be sold in plazos, each option
// priced on its own: 2 x 250 EUR, 3 x 180 EUR. The sale records the option, so
// changing these changes nothing already sold either.

interface PackageRow {
  id: string
  name: string
  session_count: number
  price_cents: number
  installment_options: unknown
  invoice_concept: string | null
}
interface Sales {
  sold: number
  open: number
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const packages = ref<PackageRow[]>([])
const sales = ref<Record<string, Sales>>({})
const loading = ref(true)

async function load() {
  const { data } = await supabase.from('packages').select('id, name, session_count, price_cents, installment_options, invoice_concept').order('name')
  packages.value = data ?? []
  loading.value = false
  // Sold is a head count; open reads only the not-closed purchases, since
  // "sessions left" compares two columns, which PostgREST cannot filter on.
  // Same rule as usePatientFinancialSummary: open means not closed and not
  // used up.
  const results = await Promise.all(
    packages.value.map((p) =>
      Promise.all([
        supabase.from('package_purchases').select('id', { count: 'exact', head: true }).eq('package_id', p.id),
        supabase.from('package_purchases').select('sessions_total, sessions_used').eq('package_id', p.id).eq('is_closed', false),
      ]),
    ),
  )
  sales.value = Object.fromEntries(
    packages.value.map((p, i) => {
      const [sold, open] = results[i]
      return [p.id, { sold: sold.count ?? 0, open: (open.data ?? []).filter((x) => x.sessions_used < x.sessions_total).length }]
    }),
  )
}
onMounted(load)

function perSession(p: { session_count: number; price_cents: number }) {
  return p.session_count > 0 ? formatEur(Math.round(p.price_cents / p.session_count)) : ''
}
function optionsOf(p: PackageRow): InstallmentOption[] {
  return readInstallmentOptions(p.installment_options)
}
function optionLabel(o: InstallmentOption) {
  if (!optionIsEven(o)) return t(`${o.installments} plazos: ${optionAmountsText(o, formatEur)}`, `${o.installments} plazos: ${optionAmountsText(o, formatEur)}`)
  return t(`${o.installments} × ${formatEur(optionFirstCents(o))}`, `${o.installments} plazos de ${formatEur(optionFirstCents(o))}`)
}
function soldLabel(id: string) {
  const s = sales.value[id]
  if (!s) return ''
  if (s.sold === 0) return t('Not sold yet', 'Aún sin vender')
  return s.sold === 1 ? t('1 sold', '1 vendido') : t(`${s.sold} sold`, `${s.sold} vendidos`)
}
function openLabel(id: string) {
  const s = sales.value[id]
  if (!s) return ''
  if (s.open === 0) return t('None open', 'Ninguno abierto')
  return t(`${s.open} with sessions left`, `${s.open} con sesiones pendientes`)
}

// --- the form, for a new bono or an existing one ---

const editing = ref<PackageRow | 'new' | null>(null)
const formName = ref('')
const formSessions = ref('10')
const formPrice = ref('')
// One row per split option, as typed: the number of plazos and what each
// costs -- one amount for all of them, or, once "a different amount each" is
// chosen, one per plazo in order ("160 now, 140 later").
interface FormOption {
  installments: string
  amount: string
  uneven: boolean
  amounts: string[]
}
const formOptions = ref<FormOption[]>([])
// packages.invoice_concept: what the factura line says for this bono; '' for its name.
const formConcept = ref('')
const centsText = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')
const saving = ref(false)
const formError = ref('')

function openNew() {
  editing.value = 'new'
  formName.value = ''
  formSessions.value = '10'
  formPrice.value = ''
  formConcept.value = ''
  formOptions.value = []
  formError.value = ''
}
function openEdit(p: PackageRow) {
  editing.value = p
  formName.value = p.name
  formSessions.value = String(p.session_count)
  formPrice.value = (p.price_cents / 100).toFixed(2).replace('.', ',')
  formConcept.value = p.invoice_concept ?? ''
  formOptions.value = optionsOf(p).map((o) => ({
    installments: String(o.installments),
    amount: centsText(optionFirstCents(o)),
    uneven: !optionIsEven(o),
    amounts: o.amountsCents.map(centsText),
  }))
  formError.value = ''
}

function addOption() {
  const used = new Set(formOptions.value.map((o) => Number.parseInt(o.installments, 10)))
  let next = 2
  while (used.has(next) && next < 24) next++
  const priceCents = parseEurosToCents(formPrice.value)
  // Starts at the up-front price split evenly: the commonest case, and a
  // number to change rather than a blank to work out.
  const amount = priceCents !== null && priceCents !== undefined && priceCents > 0 ? (Math.round(priceCents / next) / 100).toFixed(2).replace('.', ',') : ''
  formOptions.value = [...formOptions.value, { installments: String(next), amount, uneven: false, amounts: [] }]
}
// The per-plazo fields follow the number of plazos: a plazo added starts at
// the last one's amount, a plazo taken away takes its amount with it.
function plazoCount(o: FormOption): number {
  const n = Number.parseInt(o.installments, 10)
  return Number.isInteger(n) && n >= 2 && n <= 24 ? n : 0
}
function fitAmounts(o: FormOption) {
  const n = plazoCount(o)
  if (!o.uneven || !n) return
  const last = o.amounts[o.amounts.length - 1] ?? o.amount
  o.amounts = Array.from({ length: n }, (_, i) => o.amounts[i] ?? last)
}
function setUneven(o: FormOption, uneven: boolean) {
  if (uneven) {
    o.uneven = true
    o.amounts = []
    fitAmounts(o)
  } else {
    o.amount = o.amounts[0] ?? o.amount
    o.uneven = false
  }
}
function removeOption(i: number) {
  formOptions.value = formOptions.value.filter((_, j) => j !== i)
}

const formSessionsNum = computed(() => Number.parseInt(formSessions.value, 10))
// Empty is not zero: a blank price is refused, a typed 0 is a free plan.
const formPriceCents = computed(() => parseEurosToCents(formPrice.value) ?? Number.NaN)
const parsedOptions = computed<InstallmentOption[]>(() =>
  formOptions.value.map((o) => {
    const installments = Number(o.installments)
    const amountsCents = o.uneven
      ? o.amounts.map((a) => parseEurosToCents(a) ?? Number.NaN)
      : Array.from({ length: plazoCount(o) }, () => parseEurosToCents(o.amount) ?? Number.NaN)
    return { installments, amountsCents }
  }),
)
function optionTotal(i: number) {
  const o = parsedOptions.value[i]
  return o && Number.isInteger(o.installments) && o.amountsCents.length === o.installments && o.amountsCents.every(Number.isFinite) ? formatEur(optionTotalCents(o)) : ''
}
// Why the split options cannot be saved, or ''.
const optionsProblem = computed(() => {
  const seen = new Set<number>()
  for (const o of parsedOptions.value) {
    if (!Number.isInteger(o.installments) || o.installments < 2 || o.installments > 24) return t('Each option is between 2 and 24 plazos.', 'Cada opción es de 2 a 24 plazos.')
    if (o.amountsCents.length !== o.installments || o.amountsCents.some((c) => !Number.isFinite(c) || c <= 0)) return t('Each option needs what one plazo costs.', 'Cada opción necesita el importe de cada plazo.')
    if (seen.has(o.installments)) return t('Two options have the same number of plazos.', 'Hay dos opciones con el mismo número de plazos.')
    seen.add(o.installments)
  }
  return ''
})
const formValid = computed(() => formName.value.trim() !== '' && formSessionsNum.value > 0 && Number.isFinite(formPriceCents.value) && formPriceCents.value >= 0 && !optionsProblem.value)
const formPerSession = computed(() => (formValid.value ? perSession({ session_count: formSessionsNum.value, price_cents: formPriceCents.value }) : ''))

async function save() {
  formError.value = ''
  if (!formValid.value) {
    formError.value = optionsProblem.value || t('A bono needs a name, at least one session and a price.', 'Un bono necesita nombre, al menos una sesión y un precio.')
    return
  }
  saving.value = true
  const values = {
    name: formName.value.trim(),
    session_count: formSessionsNum.value,
    price_cents: formPriceCents.value,
    installment_options: writeInstallmentOptions(parsedOptions.value),
    invoice_concept: formConcept.value.trim() || null,
  }
  const { error } =
    editing.value === 'new'
      ? await supabase.from('packages').insert({ account_id: store.accountId!, ...values })
      : await supabase.from('packages').update(values).eq('id', editing.value!.id)
  saving.value = false
  if (error) {
    formError.value = error.message
    return
  }
  editing.value = null
  useBillingTemplates().invalidate()
  await load()
}

const removing = ref(false)
async function remove() {
  if (!editing.value || editing.value === 'new') return
  removing.value = true
  const { error } = await supabase.from('packages').delete().eq('id', editing.value.id)
  removing.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  editing.value = null
  useBillingTemplates().invalidate()
  await load()
}

const inputClass = 'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] font-normal text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Packages / Bonos', 'Bonos')">
      <UiBtn variant="primary" data-cy="package-add" @click="openNew">{{ t('New bono', 'Nuevo bono') }}</UiBtn>
    </PageHeader>
    <div class="flex-1 overflow-y-auto">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-4" data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
          <p class="text-[13.5px] text-ink-muted">
            {{ t('Session bundles you sell to patients, such as "Bono 10 sesiones".', 'Paquetes de sesiones que vendes a los pacientes, como "Bono 10 sesiones".') }}
          </p>

          <h2 class="mt-1 text-[16px] font-semibold text-ink-900">{{ t(`Bonos · ${packages.length}`, `Bonos · ${packages.length}`) }}</h2>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <template v-if="loading">
              <div v-for="i in 2" :key="i" class="flex flex-col gap-3 rounded-card border border-line bg-surface p-[18px]">
                <UiSkeleton class="h-4 w-32 rounded-ctlSm" />
                <UiSkeleton class="h-7 w-24 rounded-ctlSm" />
              </div>
            </template>
            <UiEmptyState
              v-else-if="packages.length === 0 && editing !== 'new'"
              class="col-span-full !py-4"
              :title="t('No bonos yet', 'Todavía no hay bonos')"
              :description="t('Create the first one to sell it from a patient\'s Billing tab.', 'Crea el primero para venderlo desde la pestaña Facturación del paciente.')"
            >
              <template #icon>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8zM14 6v12" stroke-dasharray="0" /></svg>
              </template>
              <template #actions>
                <UiBtn variant="primary" @click="openNew">{{ t('New bono', 'Nuevo bono') }}</UiBtn>
              </template>
            </UiEmptyState>

            <article v-for="p in packages" :key="p.id" data-cy="package-card" class="flex flex-col overflow-hidden rounded-card border border-line bg-surface" :class="editing !== 'new' && editing?.id === p.id ? 'ring-2 ring-brand' : ''">
              <div class="flex items-start gap-2 pb-3.5 pl-[18px] pr-2.5 pt-4">
                <div class="flex min-w-0 flex-1 flex-col gap-2.5">
                  <strong class="text-[15.5px] text-ink-900" data-cy="package-name">{{ p.name }}</strong>
                  <div class="flex flex-wrap items-baseline gap-x-2.5">
                    <span class="tabular-nums text-[23px] font-semibold text-ink-900">{{ formatEur(p.price_cents) }}</span>
                    <span class="text-[13.5px] text-ink-500">{{ p.session_count === 1 ? t('1 session', '1 sesión') : t(`${p.session_count} sessions`, `${p.session_count} sesiones`) }}</span>
                  </div>
                  <UiPill tone="brand" class="self-start">{{ t(`${perSession(p)} per session`, `${perSession(p)} por sesión`) }}</UiPill>
                  <ul v-if="optionsOf(p).length" class="flex flex-col gap-0.5 text-[13px] text-ink-700" data-cy="package-installment-options">
                    <li v-for="o in optionsOf(p)" :key="o.installments" data-cy="package-installment-option">
                      {{ t('or', 'o') }} <strong class="font-semibold text-ink-900">{{ optionLabel(o) }}</strong>
                      <span class="text-ink-500">· {{ formatEur(optionTotalCents(o)) }} {{ t('in all', 'en total') }}</span>
                    </li>
                  </ul>
                </div>
                <button
                  type="button"
                  data-cy="package-edit"
                  class="flex h-9 w-9 touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-ink-700"
                  :aria-label="t(`Edit ${p.name}`, `Editar ${p.name}`)"
                  @click="openEdit(p)"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                </button>
              </div>
              <div class="mt-auto flex flex-wrap gap-x-3 border-t border-line-row bg-surface-subtle px-[18px] py-2.5 text-[13px] text-ink-500">
                <span data-cy="package-sold">{{ soldLabel(p.id) }}</span>
                <span class="text-ink-muted" aria-hidden="true">·</span>
                <span>{{ openLabel(p.id) }}</span>
              </div>
            </article>

            <form
              v-if="editing"
              data-cy="package-form"
              class="col-span-full flex flex-col gap-3.5 rounded-card border-[1.5px] border-brand bg-surface p-[18px] shadow-focus"
              @submit.prevent="save"
            >
              <strong class="text-[15px] text-ink-900">{{ editing === 'new' ? t('New bono', 'Nuevo bono') : t(`Editing "${editing.name}"`, `Editando "${editing.name}"`) }}</strong>
              <div class="grid grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
                <label class="col-span-2 flex flex-col gap-1.5 text-[13px] font-normal text-ink-700 sm:col-span-1">
                  {{ t('Name', 'Nombre') }}
                  <input v-model="formName" data-cy="package-name-input" type="text" placeholder="Bono 10 sesiones" :class="inputClass" />
                </label>
                <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
                  {{ t('Sessions', 'Sesiones') }}
                  <input v-model="formSessions" data-cy="package-sessions-input" type="number" min="1" inputmode="numeric" :class="[inputClass, 'text-right']" />
                </label>
                <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
                  {{ t('Price (€)', 'Precio (€)') }}
                  <input v-model="formPrice" data-cy="package-price-input" type="text" inputmode="decimal" placeholder="300,00" :class="[inputClass, 'text-right']" />
                </label>
              </div>
              <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
                {{ t('Concept on the factura', 'Concepto en la factura') }}
                <input v-model="formConcept" data-cy="package-invoice-concept-input" type="text" maxlength="300" :placeholder="formName || 'Bono 10 sesiones'" :class="inputClass" />
                <span class="text-[12.5px] text-ink-muted">{{ t('What the factura line says. Empty: the name. Changes apply to new facturas only.', 'Lo que pone la línea de la factura. Vacío: el nombre. Los cambios valen para las facturas nuevas.') }}</span>
              </label>
              <fieldset class="flex flex-col gap-2 rounded-ctl border border-line bg-surface-subtle px-3.5 py-3">
                <legend class="px-1 text-[13px] font-semibold text-ink-700">{{ t('Paying in plazos', 'Pago fraccionado') }}</legend>
                <p class="text-[12.5px] text-ink-500">
                  {{ t('Optional. Each option has its own price, which can add up to more than paying at once.', 'Opcional. Cada opción tiene su propio precio, que puede sumar más que pagar de una vez.') }}
                </p>
                <div v-for="(o, i) in formOptions" :key="i" class="flex flex-wrap items-center gap-2 text-[13.5px] text-ink-700" data-cy="package-option-row">
                  <input
                    v-model="o.installments"
                    data-cy="package-option-installments"
                    type="number"
                    min="2"
                    max="24"
                    inputmode="numeric"
                    :aria-label="t('Number of plazos', 'Número de plazos')"
                    :class="[inputClass, '!w-20 text-right']"
                    @input="fitAmounts(o)"
                  />
                  <template v-if="o.uneven">
                    <span>{{ t('plazos:', 'plazos:') }}</span>
                    <template v-for="(_, j) in o.amounts" :key="j">
                      <span v-if="j > 0" class="text-ink-500">+</span>
                      <input
                        v-model="o.amounts[j]"
                        data-cy="package-option-plazo-amount"
                        type="text"
                        inputmode="decimal"
                        placeholder="150,00"
                        :aria-label="t(`Plazo ${j + 1} (€)`, `Plazo ${j + 1} (€)`)"
                        :class="[inputClass, '!w-24 text-right']"
                      />
                    </template>
                    <span>€</span>
                  </template>
                  <template v-else>
                  <span>{{ t('plazos of', 'plazos de') }}</span>
                  <input
                    v-model="o.amount"
                    data-cy="package-option-amount"
                    type="text"
                    inputmode="decimal"
                    placeholder="250,00"
                    :aria-label="t('Each plazo (€)', 'Cada plazo (€)')"
                    :class="[inputClass, '!w-28 text-right']"
                  />
                  <span>€</span>
                  </template>
                  <span v-if="optionTotal(i)" class="text-ink-500" data-cy="package-option-total">= {{ optionTotal(i) }} {{ t('in all', 'en total') }}</span>
                  <button type="button" class="text-[12.5px] text-brand hover:underline" data-cy="package-option-uneven" @click="setUneven(o, !o.uneven)">
                    {{ o.uneven ? t('Same amount each', 'Mismo importe en todos') : t('A different amount each', 'Un importe distinto en cada uno') }}
                  </button>
                  <button
                    type="button"
                    class="ml-auto flex h-8 w-8 touch:h-11 touch:w-11 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface hover:text-danger-text"
                    :aria-label="t('Remove this option', 'Quitar esta opción')"
                    data-cy="package-option-remove"
                    @click="removeOption(i)"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                  </button>
                </div>
                <UiBtn variant="ghost" size="sm" class="self-start" data-cy="package-option-add" :disabled="formOptions.length >= 12" @click="addOption">
                  {{ t('Add a plazos option', 'Añadir opción en plazos') }}
                </UiBtn>
              </fieldset>
              <div class="flex flex-wrap items-center gap-2.5">
                <UiBtn v-if="editing !== 'new'" data-cy="package-remove" class="!border-danger-border !text-danger-text" :disabled="removing" @click="remove">
                  {{ t('Remove bono', 'Eliminar bono') }}
                </UiBtn>
                <span class="flex-1 text-[13.5px] text-ink-500">
                  <template v-if="formPerSession">{{ t('That is', 'Son') }} <strong class="text-ink-900">{{ t(`${formPerSession} per session`, `${formPerSession} por sesión`) }}</strong>.</template>
                </span>
                <UiBtn variant="ghost" @click="editing = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
                <UiBtn variant="primary" type="submit" data-cy="package-save" :disabled="saving">
                  {{ saving ? t('Saving…', 'Guardando…') : editing === 'new' ? t('Create bono', 'Crear bono') : t('Save', 'Guardar') }}
                </UiBtn>
              </div>
              <p v-if="formError" class="text-[12.5px] font-normal text-danger-text">{{ formError }}</p>
            </form>
          </div>

          <p class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] leading-snug text-ink-700">
            {{ t('Changing or removing a bono only affects future sales. Bonos already sold keep their sessions, price and plazos.', 'Cambiar o eliminar un bono solo afecta a las ventas futuras. Los bonos ya vendidos conservan sus sesiones, su precio y sus plazos.') }}
          </p>
        </div>
      </div>
    </div>
  </div>
</template>
