<script setup lang="ts">
import type { TablesUpdate } from '~/types/database.types'
import { SIF_NAME, SIF_VERSION } from '~/utils/sifIdentity'
import { exemptionClause } from '~/utils/facturaTax'

// Settings > Facturación: what makes a factura legal. Each clinic's fiscal
// data, IVA, the factura and rectificativa series, and how many services say
// their own «concepto en la factura». Receipts -- the visit's justificante,
// with no fiscal value -- have their own page now (/settings/receipts).
//
// «Lujo y simplicidad» (canvas 2, 11 Dec 2026): hairline rows, no cards, and
// saved as it is changed. A choice saves at once; a number or a prefix when
// the field is left, because a number can only move forward and saving every
// keystroke of "120" would spend 1 and 12 on the way.
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()
const { preference: lang } = useLang()

const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

// --- IVA ------------------------------------------------------------------------
// ColumnaQuiro's services are exempt (art. 20.Uno.3, cause E1), which is the
// default; a clinic that is not exempt sets a rate. Applies to facturas issued
// from now on -- each factura stores its own rate and cause.
const taxMode = ref<'exempt' | 'taxed'>('exempt')
const exemptionCode = ref('E1')
const taxRate = ref('21')
const EXEMPTION_CODES = ['E1', 'E2', 'E3', 'E4', 'E5', 'E6'] as const
const taxRateBp = computed(() => Math.round(Number(String(taxRate.value).replace(',', '.')) * 100))
const taxError = computed(() => {
  if (taxMode.value !== 'taxed') return ''
  const bp = taxRateBp.value
  return Number.isFinite(bp) && bp > 0 && bp <= 3000 ? '' : t('The IVA rate is a percentage between 0 and 30, e.g. 21.', 'El tipo de IVA es un porcentaje entre 0 y 30, p. ej. 21.')
})

async function writeAccount(update: TablesUpdate<'accounts'>) {
  saveState.value = 'saving'
  // Read back: an update a policy refuses is not an error, it changes nothing.
  const { data, error } = await supabase.from('accounts').update(update).eq('id', store.accountId!).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return false
  }
  saveState.value = 'saved'
  return true
}

async function saveTax() {
  if (taxError.value) return
  // Exempt: rate 0 and the cause, which the factura has to cite. Taxed: the
  // rate, and no cause -- facturas_tax_coherent_check refuses both at once.
  await writeAccount({
    factura_tax_rate_bp: taxMode.value === 'taxed' ? taxRateBp.value : 0,
    factura_tax_exemption_code: taxMode.value === 'exempt' ? exemptionCode.value : null,
  })
}
function setTaxMode(m: 'exempt' | 'taxed') {
  if (taxMode.value === m) return
  taxMode.value = m
  saveTax()
}

// --- Numbering -------------------------------------------------------------------
// The next numbers are sent only when changed: loading 89 and saving 89 back
// after the desk issued 89 in the meantime would read as moving the count
// backwards, which the database refuses.
interface FacturaNumbering {
  year: number
  factura_prefix: string
  rectificativa_prefix: string
  next_factura: number
  next_rectificativa: number
}
const numbering = ref<FacturaNumbering | null>(null)
const facturaPrefix = ref('')
const rectificativaPrefix = ref('')
const nextFactura = ref('')
const nextRectificativa = ref('')
const PREFIX = /^[A-Za-z0-9]{1,10}$/

function facturaNumberPreview(prefix: string, next: string | number) {
  const n = parseInt(String(next), 10)
  return `${prefix.trim() || '…'}-${numbering.value?.year ?? ''}-${String(Number.isFinite(n) ? n : 1).padStart(4, '0')}`
}

const numberingError = computed(() => {
  if (!numbering.value) return ''
  if (!PREFIX.test(facturaPrefix.value.trim()) || !PREFIX.test(rectificativaPrefix.value.trim())) {
    return t('A prefix is 1 to 10 letters or digits.', 'Un prefijo tiene de 1 a 10 letras o números.')
  }
  if (facturaPrefix.value.trim().toUpperCase() === rectificativaPrefix.value.trim().toUpperCase()) {
    return t('Facturas and rectificativas need different prefixes.', 'Las facturas y las rectificativas necesitan prefijos distintos.')
  }
  const checks: [string, number][] = [[String(nextFactura.value), numbering.value.next_factura], [String(nextRectificativa.value), numbering.value.next_rectificativa]]
  for (const [value, current] of checks) {
    const n = parseInt(value, 10)
    if (!Number.isInteger(n) || n < 1 || n > 999999) return t('The next number must be between 1 and 999999.', 'El próximo número debe estar entre 1 y 999999.')
    if (n < current) {
      return t(`The next number can only move forward: numbers below ${current} are already used this year.`, `El próximo número solo puede avanzar: los números por debajo de ${current} ya se han usado este año.`)
    }
  }
  return ''
})

function changedNext(value: string | number, current: number) {
  const n = parseInt(String(value), 10)
  return n === current ? null : n
}

async function loadNumbering() {
  const { data } = await supabase.rpc('get_factura_numbering', { p_account_id: store.accountId! })
  const row = data as unknown as FacturaNumbering | null
  numbering.value = row
  if (row) {
    facturaPrefix.value = row.factura_prefix
    rectificativaPrefix.value = row.rectificativa_prefix
    nextFactura.value = String(row.next_factura)
    nextRectificativa.value = String(row.next_rectificativa)
  }
}

// One save at a time: a prefix left for the next-number field saves while the
// number is being typed, and the second save must compare against what the
// first one stored, not against what was loaded.
let numberingChain: Promise<void> = Promise.resolve()
function saveNumbering() {
  numberingChain = numberingChain.then(writeNumbering, writeNumbering)
  return numberingChain
}

async function writeNumbering() {
  const n = numbering.value
  if (!n || numberingError.value) return
  const sent = {
    facturaPrefix: facturaPrefix.value.trim(),
    rectificativaPrefix: rectificativaPrefix.value.trim(),
    nextFactura: String(nextFactura.value),
    nextRectificativa: String(nextRectificativa.value),
  }
  const unchanged =
    sent.facturaPrefix === n.factura_prefix &&
    sent.rectificativaPrefix === n.rectificativa_prefix &&
    changedNext(sent.nextFactura, n.next_factura) === null &&
    changedNext(sent.nextRectificativa, n.next_rectificativa) === null
  if (unchanged) return
  saveState.value = 'saving'
  const { error } = await supabase.rpc('set_factura_numbering', {
    p_account_id: store.accountId!,
    p_factura_prefix: sent.facturaPrefix,
    p_rectificativa_prefix: sent.rectificativaPrefix,
    p_next_factura: changedNext(sent.nextFactura, n.next_factura),
    p_next_rectificativa: changedNext(sent.nextRectificativa, n.next_rectificativa),
  })
  if (error) {
    saveState.value = 'error'
    showToast(error.message, 'error')
    return
  }
  // The stored values become the baseline; a field typed into while this was
  // out keeps what was typed.
  const { data } = await supabase.rpc('get_factura_numbering', { p_account_id: store.accountId! })
  const row = data as unknown as FacturaNumbering | null
  if (row) {
    numbering.value = row
    if (facturaPrefix.value.trim() === sent.facturaPrefix) facturaPrefix.value = row.factura_prefix
    if (rectificativaPrefix.value.trim() === sent.rectificativaPrefix) rectificativaPrefix.value = row.rectificativa_prefix
    if (String(nextFactura.value) === sent.nextFactura) nextFactura.value = String(row.next_factura)
    if (String(nextRectificativa.value) === sent.nextRectificativa) nextRectificativa.value = String(row.next_rectificativa)
  }
  saveState.value = 'saved'
}

// --- Concepto en la factura --------------------------------------------------------
// Edited on each type and bono; here only how many say their own, so whoever
// checks the facturas sees what is left without the whole list.
const concepts = ref<{ types: [number, number]; bonos: [number, number] } | null>(null)
async function loadConcepts() {
  const [types, bonos] = await Promise.all([
    supabase.from('appointment_types').select('invoice_concept').is('archived_at', null),
    supabase.from('packages').select('invoice_concept'),
  ])
  const count = (rows: { invoice_concept: string | null }[] | null): [number, number] => [(rows ?? []).filter((r) => r.invoice_concept?.trim()).length, (rows ?? []).length]
  concepts.value = { types: count(types.data), bonos: count(bonos.data) }
}

async function load() {
  loading.value = true
  const { data } = await supabase.from('accounts').select('factura_tax_rate_bp, factura_tax_exemption_code').eq('id', store.accountId!).maybeSingle()
  if (data) {
    taxMode.value = data.factura_tax_exemption_code || !data.factura_tax_rate_bp ? 'exempt' : 'taxed'
    exemptionCode.value = data.factura_tax_exemption_code ?? 'E1'
    taxRate.value = data.factura_tax_rate_bp ? String(data.factura_tax_rate_bp / 100).replace('.', ',') : '21'
  }
  await Promise.all([loadNumbering(), loadConcepts()])
  loading.value = false
}
onMounted(load)

// --- fiscal data -------------------------------------------------------------------
// One taxpayer per account: the oldest clinic's legal name and NIF go on every
// factura (fill_factura_issuer), each location only its own address. Edited
// here and only here since the location page's redesign (canvas Ajustes 4):
// a row opens in place, its legal name and NIF (the issuing location's only)
// and the pie de factura save when each field is left. The address stays on
// the location's page, where patients' copy of it is edited too.
//
// Writing a clinic needs clinic_config (the clinics policy), not this page's
// billing_config, so whoever has only the latter reads the rows and no more.
const fiscalClinicId = ref<string | null>(null)
onMounted(async () => {
  const { data } = await supabase.from('clinics').select('id').order('created_at').limit(1).maybeSingle()
  fiscalClinicId.value = data?.id ?? null
})
type FiscalFields = { id?: string; name?: string; legal_name?: string | null; tax_id?: string | null; address?: string | null }
const isFiscalClinic = (c: FiscalFields) => !fiscalClinicId.value || c.id === fiscalClinicId.value
const fiscalComplete = (c: FiscalFields) => (isFiscalClinic(c) ? !!(c.legal_name && c.tax_id && c.address) : !!c.address)
function missingLabel(c: FiscalFields) {
  const missing = [isFiscalClinic(c) && !c.legal_name && t('legal name', 'razón social'), isFiscalClinic(c) && !c.tax_id && t('NIF', 'NIF'), !c.address && t('address', 'dirección')].filter(Boolean)
  if (missing.length === 3) return t('Not filled in', 'Sin rellenar')
  return t(`Missing ${missing.join(', ')}`, `Falta ${missing.join(', ')}`)
}
const firstIncomplete = computed(() => store.clinics.find((c) => !fiscalComplete(c)) ?? null)

const route = useRoute()
const router = useRouter()
const { can } = usePermission()
const canEditFiscal = computed(() => can('clinic_config'))
// Declared before the #fiscal-<id> watcher below, which runs during setup and
// flushes what is waiting before it opens a row.
type FiscalKey = 'legal_name' | 'tax_id' | 'invoice_footer_text'
const fiscalTimers = new Map<string, ReturnType<typeof setTimeout>>()
// What each field is being saved as right now: leaving a field fires both blur
// and change, and the second must not send the same value again.
const fiscalInFlight = new Map<string, string>()
let fiscalSaving = 0
const openFiscal = ref<string | null>(null)
const fiscalDraft = ref({ legal_name: '', tax_id: '', invoice_footer_text: '' })
function openFiscalRow(id: string | null) {
  flushFiscal()
  openFiscal.value = id
  const c = store.clinics.find((x) => x.id === id)
  fiscalDraft.value = { legal_name: c?.legal_name ?? '', tax_id: c?.tax_id ?? '', invoice_footer_text: c?.invoice_footer_text ?? '' }
}
function toggleFiscal(id: string) {
  router.replace({ hash: openFiscal.value === id ? '' : `#fiscal-${id}` })
}
// #fiscal-<clinic> opens that row: the link from a location's page, and from
// the status line above.
watch(
  () => [route.hash, store.clinics.length] as const,
  ([hash]) => {
    const id = hash.startsWith('#fiscal-') ? hash.slice('#fiscal-'.length) : null
    if (id === openFiscal.value) return
    openFiscalRow(id && store.clinics.some((c) => c.id === id) ? id : null)
    if (openFiscal.value) nextTick(() => document.getElementById(`fiscal-${id}`)?.scrollIntoView({ block: 'center' }))
  },
  { immediate: true },
)
// Each field saves a moment after typing stops and at once when it is left, so
// nothing depends on the browser's change event (which a field can be left
// without). The clinic and the value are taken when the save is queued: the
// row can be closed, or another opened, before it runs.
function settleFiscal() {
  // Only the last save to land, with nothing else waiting, may say «Guardado».
  if (fiscalSaving === 0 && fiscalTimers.size === 0 && saveState.value === 'saving') saveState.value = 'saved'
}
function queueFiscal(key: FiscalKey, now = false) {
  const id = openFiscal.value
  if (!id || !canEditFiscal.value) return
  const slot = `${id}:${key}`
  clearTimeout(fiscalTimers.get(slot))
  fiscalTimers.delete(slot)
  const value = fiscalDraft.value[key].trim()
  const c = store.clinics.find((x) => x.id === id)
  if (!c || value === (c[key] ?? '').trim() || fiscalInFlight.get(slot) === value) return settleFiscal()
  saveState.value = 'saving'
  if (now) return void saveFiscal(id, key, value)
  fiscalTimers.set(slot, setTimeout(() => {
    fiscalTimers.delete(slot)
    void saveFiscal(id, key, value)
  }, 700))
}
function flushFiscal() {
  for (const slot of [...fiscalTimers.keys()]) {
    const [id, key] = slot.split(':') as [string, FiscalKey]
    clearTimeout(fiscalTimers.get(slot))
    fiscalTimers.delete(slot)
    const value = id === openFiscal.value ? fiscalDraft.value[key].trim() : null
    if (value !== null) void saveFiscal(id, key, value)
  }
}
async function saveFiscal(id: string, key: FiscalKey, value: string) {
  const c = store.clinics.find((x) => x.id === id)
  if (!c || value === (c[key] ?? '').trim()) return settleFiscal()
  const slot = `${id}:${key}`
  fiscalInFlight.set(slot, value)
  fiscalSaving++
  const { data, error } = await supabase.from('clinics').update({ [key]: value || null } as TablesUpdate<'clinics'>).eq('id', id).select('id')
  fiscalSaving--
  if (fiscalInFlight.get(slot) === value) fiscalInFlight.delete(slot)
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return
  }
  // Every page reads the store's copy (the status line here included).
  c[key] = value || null
  settleFiscal()
}
onBeforeRouteLeave(flushFiscal)
onBeforeUnmount(flushFiscal)

// --- VeriFactu, as half a line in the header ------------------------------------
// Only owners can read its settings.
const verifactu = ref<{ mode: 'off' | 'test' | 'live'; productionFrom: string | null } | null>(null)
onMounted(async () => {
  if (!store.isOwner) return
  try {
    verifactu.value = await useStaffFetch<{ mode: 'off' | 'test' | 'live'; productionFrom: string | null }>('/api/verifactu/settings')
  } catch {
    verifactu.value = null
  }
})
const verifactuLine = computed(() => {
  const v = verifactu.value
  if (!v) return ''
  if (v.mode === 'off') return t('VeriFactu off', 'VeriFactu desactivado')
  if (v.mode === 'test') return t('VeriFactu in test', 'VeriFactu en pruebas')
  const day = v.productionFrom ? new Date(v.productionFrom).toLocaleDateString(uiLocaleTag(lang.value), { timeZone: 'Europe/Madrid', day: 'numeric', month: 'short', year: 'numeric' }) : ''
  return v.productionFrom && new Date(v.productionFrom).getTime() > Date.now() ? t(`VeriFactu live from ${day}`, `VeriFactu en producción desde el ${day}`) : t(`VeriFactu live since ${day}`, `VeriFactu en producción desde el ${day}`)
})

const inputClass = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const row = 'flex min-h-[56px] items-center gap-4 border-t border-line-row py-2'
const hint = 'text-[13px] leading-snug text-ink-500'
const h2 = 'text-[16px] font-medium text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Invoicing', 'Facturación')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-10" data-cy="invoicing-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-col gap-2.5">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Invoicing', 'Facturación') }}</h2>
            <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-ink-500" data-cy="invoicing-status">
              <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="firstIncomplete ? 'bg-warning-accent' : 'bg-success-accent'" aria-hidden="true" />
              <NuxtLink v-if="firstIncomplete" :to="`#fiscal-${firstIncomplete.id}`" class="text-ink-900 underline underline-offset-[3px]">
                {{ t(`${firstIncomplete.name}: ${missingLabel(firstIncomplete).toLowerCase()}`, `${firstIncomplete.name}: ${missingLabel(firstIncomplete).toLowerCase()}`) }}
              </NuxtLink>
              <span v-else class="text-ink-900">{{ t('Ready to issue facturas', 'Lista para emitir facturas') }}</span>
              <span v-if="verifactuLine">· {{ verifactuLine }}</span>
            </p>
          </header>

          <!-- Fiscal data -->
          <section id="fiscal" aria-labelledby="h-fiscal" class="scroll-mt-4">
            <h3 id="h-fiscal" :class="[h2, 'pb-3']">{{ t('Fiscal data', 'Datos fiscales') }}</h3>
            <p v-if="store.clinics.length === 0" :class="[row, hint]">{{ t('No clinics yet.', 'Todavía no hay clínicas.') }}</p>
            <div
              v-for="(c, i) in store.clinics"
              :id="`fiscal-${c.id}`"
              :key="c.id"
              data-cy="fiscal-clinic"
              :data-clinic="c.id"
              class="scroll-mt-4 border-t border-line-row"
              :class="i === store.clinics.length - 1 ? 'border-b' : ''"
            >
              <button
                type="button"
                class="flex min-h-[64px] w-full items-center gap-4 py-2 text-left hover:bg-surface-subtle"
                :aria-expanded="openFiscal === c.id"
                :aria-controls="`fiscal-edit-${c.id}`"
                data-cy="fiscal-clinic-toggle"
                @click="toggleFiscal(c.id)"
              >
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ c.name }}</span>
                  <span v-if="fiscalComplete(c)" class="truncate text-[13px] text-ink-500">{{ [c.legal_name, c.tax_id, c.address].filter(Boolean).join(' · ') }}</span>
                  <span v-else class="text-[13px] text-warning-text" data-cy="fiscal-missing">{{ missingLabel(c) }}</span>
                  <span v-if="c.invoice_footer_text && openFiscal !== c.id" class="truncate text-[13px] text-ink-500" data-cy="fiscal-footer">{{ t(`Footer: «${c.invoice_footer_text}»`, `Pie: «${c.invoice_footer_text}»`) }}</span>
                </span>
                <span v-if="isFiscalClinic(c) && store.clinics.length > 1" class="text-[13px] text-ink-500" data-cy="fiscal-issuer">{{ t('Issues the facturas', 'Emite las facturas') }}</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-faint3 transition-transform" :class="openFiscal === c.id ? 'rotate-90' : ''" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </button>
              <div v-if="openFiscal === c.id" :id="`fiscal-edit-${c.id}`" class="flex flex-col gap-4 pb-5 pt-1" data-cy="fiscal-edit">
                <p v-if="!isFiscalClinic(c)" class="text-[13.5px] leading-snug text-ink-500" data-cy="clinic-fiscal-elsewhere">
                  {{ t('Its facturas carry the legal name and NIF of the location that issues them all: the account is one taxpayer. What differs per location is the address, the footer and the logo.', 'Sus facturas llevan la razón social y el NIF de la sede que las emite todas: la cuenta es un solo contribuyente. Lo que cambia por sede es la dirección, el pie y el logotipo.') }}
                </p>
                <div v-else class="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                  <label class="flex flex-col gap-1.5 text-[14px] text-ink-900">
                    <span class="inline-flex items-center gap-1">{{ t('Legal name', 'Razón social') }}<SettingsInfoTip :text="t('Every factura carries this legal name and NIF, whichever location it is issued from.', 'Todas las facturas llevan esta razón social y este NIF, sea cual sea la sede que la emite.')" /></span>
                    <input v-model="fiscalDraft.legal_name" data-cy="clinic-legal-name" type="text" :disabled="!canEditFiscal" :class="[inputClass, 'w-full disabled:bg-surface-subtle']" @input="queueFiscal('legal_name')" @change="queueFiscal('legal_name', true)" @blur="queueFiscal('legal_name', true)" />
                  </label>
                  <label class="flex flex-col gap-1.5 text-[14px] text-ink-900">
                    {{ t('Tax ID', 'NIF / CIF') }}
                    <input v-model="fiscalDraft.tax_id" data-cy="clinic-tax-id" type="text" placeholder="B12345678" :disabled="!canEditFiscal" :class="[inputClass, 'w-full disabled:bg-surface-subtle', !fiscalDraft.tax_id.trim() ? '!border-warning-accent' : '']" @input="queueFiscal('tax_id')" @change="queueFiscal('tax_id', true)" @blur="queueFiscal('tax_id', true)" />
                    <span v-if="!fiscalDraft.tax_id.trim()" class="text-[13px] text-warning-text" data-cy="clinic-fiscal-incomplete">{{ t('Missing. Without it no factura can be issued.', 'Falta. Sin NIF no se pueden emitir facturas.') }}</span>
                  </label>
                </div>
                <label class="flex flex-col gap-1.5 text-[14px] text-ink-900">
                  <span class="inline-flex items-center gap-1">{{ t('Invoice footer', 'Pie de factura') }}<SettingsInfoTip :text="t('Printed at the foot of facturas and receipts. Changes apply to new facturas; ones already issued keep what they were issued with.', 'Se imprime al pie de facturas y recibos. Los cambios valen para las facturas nuevas; las ya emitidas conservan lo que tenían.')" /></span>
                  <textarea v-model="fiscalDraft.invoice_footer_text" data-cy="clinic-footer" rows="2" :disabled="!canEditFiscal" :class="[inputClass, 'h-[72px] w-full resize-y py-2.5 leading-snug disabled:bg-surface-subtle']" @input="queueFiscal('invoice_footer_text')" @change="queueFiscal('invoice_footer_text', true)" @blur="queueFiscal('invoice_footer_text', true)" />
                </label>
                <p class="text-[13.5px] text-ink-500">
                  <template v-if="c.address">{{ t(`Address: ${c.address}.`, `Dirección: ${c.address}.`) }}</template>
                  <template v-else><span class="text-warning-text">{{ t('No address yet.', 'Aún sin dirección.') }}</span></template>
                  <NuxtLink v-if="canEditFiscal" :to="`/settings/clinics/${c.id}`" class="ml-1 text-ink-900 underline decoration-line-control underline-offset-[3px]" data-cy="fiscal-address-link">{{ t('Edit it in the location', 'Editarla en la sede') }}</NuxtLink>
                </p>
                <p v-if="!canEditFiscal" class="text-[13.5px] text-ink-500">{{ t('Only someone who can change the clinics can change these.', 'Solo quien puede cambiar las clínicas puede cambiar esto.') }}</p>
              </div>
            </div>
          </section>

          <template v-if="loading">
            <UiSkeleton class="h-32 w-full rounded-ctl" />
            <UiSkeleton class="h-32 w-full rounded-ctl" />
          </template>
          <template v-else>
            <!-- IVA -->
            <section id="tax" aria-labelledby="h-tax" class="scroll-mt-4" data-cy="factura-tax">
              <h3 id="h-tax" :class="[h2, 'flex items-center gap-1.5 pb-3']">
                {{ t('IVA', 'IVA') }}
                <span
                  class="inline-flex h-[22px] w-[22px] items-center justify-center rounded-ctl text-ink-faint3"
                  tabindex="0"
                  role="img"
                  :aria-label="t('Applies to new facturas; those already issued do not change.', 'Se aplica a las facturas nuevas; las ya emitidas no cambian.')"
                  :title="t('Applies to new facturas; those already issued do not change.', 'Se aplica a las facturas nuevas; las ya emitidas no cambian.')"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.01" /></svg>
                </span>
              </h3>
              <div :class="row">
                <span class="flex-1 text-[14.5px] text-ink-900">{{ t('Facturas are', 'Las facturas van') }}</span>
                <span class="inline-flex rounded-[9px] bg-chip-bg p-[3px]" role="radiogroup" :aria-label="t('IVA treatment', 'Tratamiento del IVA')">
                  <button
                    v-for="m in [{ v: 'exempt' as const, label: t('Exempt', 'Exentas'), cy: 'tax-exempt' }, { v: 'taxed' as const, label: t('With IVA', 'Con IVA'), cy: 'tax-taxed' }]"
                    :key="m.v"
                    type="button"
                    role="radio"
                    :aria-checked="taxMode === m.v"
                    :data-cy="m.cy"
                    class="h-[30px] touch:h-11 rounded-[7px] px-3.5 text-[14px]"
                    :class="taxMode === m.v ? 'bg-surface font-medium text-ink-900 shadow-card' : 'text-ink-500'"
                    @click="setTaxMode(m.v)"
                  >{{ m.label }}</button>
                </span>
              </div>
              <label v-if="taxMode === 'exempt'" :class="[row, 'border-b']">
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ t('Reason for the exemption', 'Motivo de la exención') }}</span>
                  <span :class="hint">{{ t('Health care by a registered professional is exempt.', 'La asistencia de un profesional sanitario colegiado está exenta.') }}</span>
                </span>
                <select v-model="exemptionCode" data-cy="tax-exemption-code" :class="[inputClass, 'w-full max-w-[330px]']" @change="saveTax">
                  <option v-for="code in EXEMPTION_CODES" :key="code" :value="code">{{ code }} · {{ exemptionClause(code) }}</option>
                </select>
              </label>
              <label v-else :class="[row, 'border-b']">
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ t('IVA rate', 'Tipo de IVA') }}</span>
                  <span v-if="taxError" class="text-[13px] text-danger-text" data-cy="tax-error">{{ taxError }}</span>
                  <span v-else :class="hint">{{ t('Prices already include it: the factura splits what was paid into base and cuota.', 'Los precios ya lo incluyen: la factura separa lo pagado en base y cuota.') }}</span>
                </span>
                <span class="flex items-center gap-2 text-[14px] text-ink-500">
                  <input v-model="taxRate" type="text" inputmode="decimal" data-cy="tax-rate" :aria-label="t('IVA rate (%)', 'Tipo de IVA (%)')" :class="[inputClass, 'w-20 text-right', taxError ? 'border-danger-text' : '']" @change="saveTax" />
                  %
                </span>
              </label>
            </section>

            <!-- Numbering -->
            <section id="numbering" aria-labelledby="h-num" class="scroll-mt-4" data-cy="factura-numbering">
              <div class="flex flex-col gap-1 pb-3">
                <h3 id="h-num" :class="h2">{{ t('Numbering', 'Numeración') }}</h3>
                <p :class="hint">{{ t('PREFIX-YEAR-NUMBER, starting again at 1 every year. A number can move forward, never back.', 'PREFIJO-AÑO-NÚMERO, y vuelve a 1 cada año. Un número puede avanzar, nunca retroceder.') }}</p>
              </div>
              <template v-if="numbering">
                <div class="hidden grid-cols-[minmax(0,1fr)_96px_120px_150px] gap-x-4 pb-1.5 text-[13px] text-ink-500 sm:grid">
                  <span /><span>{{ t('Prefix', 'Prefijo') }}</span><span>{{ t(`Next (${numbering.year})`, `Próximo (${numbering.year})`) }}</span><span>{{ t('Comes out as', 'Así sale') }}</span>
                </div>
                <div v-for="(s, i) in [
                  { key: 'factura', label: t('Facturas', 'Facturas'), prefix: facturaPrefix, next: nextFactura, min: numbering.next_factura },
                  { key: 'rectificativa', label: t('Rectificativas', 'Rectificativas'), prefix: rectificativaPrefix, next: nextRectificativa, min: numbering.next_rectificativa },
                ]" :key="s.key" class="grid grid-cols-2 items-center gap-x-4 gap-y-2 border-t border-line-row py-2.5 sm:grid-cols-[minmax(0,1fr)_96px_120px_150px]" :class="i === 1 ? 'border-b' : ''">
                  <span class="col-span-2 text-[14.5px] text-ink-900 sm:col-span-1">{{ s.label }}</span>
                  <input
                    :value="s.prefix"
                    type="text"
                    maxlength="10"
                    :data-cy="`${s.key}-prefix`"
                    :aria-label="s.key === 'factura' ? t('Factura prefix', 'Prefijo de facturas') : t('Rectificativa prefix', 'Prefijo de rectificativas')"
                    :class="[inputClass, 'w-full']"
                    @input="(s.key === 'factura' ? (facturaPrefix = ($event.target as HTMLInputElement).value) : (rectificativaPrefix = ($event.target as HTMLInputElement).value))"
                    @change="saveNumbering"
                  />
                  <input
                    :value="s.next"
                    type="number"
                    :min="s.min"
                    :data-cy="`${s.key}-next`"
                    :aria-label="s.key === 'factura' ? t(`Next factura number (${numbering.year})`, `Próximo número de factura (${numbering.year})`) : t(`Next rectificativa number (${numbering.year})`, `Próximo número de rectificativa (${numbering.year})`)"
                    :class="[inputClass, 'w-full text-right']"
                    @input="(s.key === 'factura' ? (nextFactura = ($event.target as HTMLInputElement).value) : (nextRectificativa = ($event.target as HTMLInputElement).value))"
                    @change="saveNumbering"
                  />
                  <code class="col-span-2 font-mono text-[13.5px] text-ink-500 sm:col-span-1" :data-cy="`${s.key}-preview`">{{ facturaNumberPreview(s.prefix, s.next) }}</code>
                </div>
              </template>
              <p v-if="numberingError" class="pt-2.5 text-[13px] text-danger-text" data-cy="factura-numbering-error">{{ numberingError }}</p>
            </section>

            <!-- Concepto en la factura -->
            <section id="concept" aria-labelledby="h-concept" class="scroll-mt-4" data-cy="invoice-concepts">
              <h3 id="h-concept" :class="[h2, 'pb-3']">{{ t('Concept on the factura', 'Concepto en la factura') }}</h3>
              <NuxtLink to="/settings/appointment-types" :class="[row, 'hover:bg-surface-subtle']" data-cy="invoice-concepts-types">
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ t('Appointment types', 'Tipos de cita') }}</span>
                  <span :class="hint">{{ concepts ? t(`${concepts.types[0]} of ${concepts.types[1]} with their own concept; the rest show their name`, `${concepts.types[0]} de ${concepts.types[1]} con concepto propio; el resto sale con su nombre`) : '…' }}</span>
                </span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-faint3" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </NuxtLink>
              <NuxtLink to="/settings/packages" :class="[row, 'border-b hover:bg-surface-subtle']" data-cy="invoice-concepts-bonos">
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ t('Bonos', 'Bonos') }}</span>
                  <span :class="hint">{{ concepts ? t(`${concepts.bonos[0]} of ${concepts.bonos[1]} with their own concept`, `${concepts.bonos[0]} de ${concepts.bonos[1]} con concepto propio`) : '…' }}</span>
                </span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-faint3" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </NuxtLink>
            </section>
          </template>

          <!-- RD 1007/2023 requires the producer's declaración responsable to be
               visible inside the invoicing system itself, for the version that is
               running -- publishing it externally is necessary but not enough. -->
          <p class="text-[13px] text-ink-500">
            {{ t('Invoicing system', 'Sistema informático de facturación') }}: {{ SIF_NAME }} {{ SIF_VERSION }} ·
            <NuxtLink to="/legal/declaracion-responsable" class="underline underline-offset-[3px]">{{ t('responsible declaration', 'declaración responsable') }}</NuxtLink>
          </p>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />
  </div>
</template>
