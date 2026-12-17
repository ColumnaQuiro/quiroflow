<script setup lang="ts">
import { formatShortDateYear } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import { addBonoExpiry, bonoExpiryLengthText, bonoExpiryRuleText, bonoLocalToday, readBonoExpiryRule, type BonoExpiryFrom, type BonoExpiryUnit } from '~/utils/bonoExpiry'
import { moveItem, parseEurosToCents } from '~/utils/appointmentTypes'
import type { BonoOptionDraft } from '~/components/settings/BonoOptionEditor.vue'
import { optionAmountsText, optionFirstCents, optionIsEven, optionTotalCents, readInstallmentOptions, writeInstallmentOptions, type InstallmentOption } from '~/utils/bonoInstallments'
import { BONO_TEMPLATE_SALES_DAYS, BONO_TEMPLATE_SORTS, bonoTemplateSales, bonoTemplateSortLabel, isBonoTemplateSort, sortBonoTemplates, type BonoTemplateSale, type BonoTemplateSort } from '~/utils/bonoTemplateOrder'

// Bono templates. A sale copies the name, session count and price into
// package_purchases, so editing or removing a template here changes what is
// sold from now on and nothing already sold -- which is why editing is safe
// to offer at all.
//
// Besides its price (paid at once), a bono can be sold in plazos, each option
// priced on its own: 2 x 250 EUR, 3 x 180 EUR. The sale records the option, so
// changing these changes nothing already sold either.
//
// «Lujo y simplicidad» (Ajustes 5 · Lo que vendes, 11 Dec 2026): the list in
// rows and each bono in a side panel that saves itself. No sales figures
// here: what was sold and the sessions still to use are in Informes › Bonos.

interface PackageRow {
  id: string
  name: string
  session_count: number
  price_cents: number
  installment_options: unknown
  invoice_concept: string | null
  expires_after_count: number | null
  expires_after_unit: string | null
  expires_from: string
  position: number | null
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { preference: lang } = useLang()
const { showToast } = useToast()

const packages = ref<PackageRow[]>([])
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

async function load() {
  const [{ data }, account] = await Promise.all([
    supabase.from('packages').select('id, name, session_count, price_cents, installment_options, invoice_concept, expires_after_count, expires_after_unit, expires_from, position').order('name'),
    supabase.from('accounts').select('bono_sort').eq('id', store.accountId!).maybeSingle(),
  ])
  packages.value = data ?? []
  bonoSort.value = isBonoTemplateSort(account.data?.bono_sort) ? account.data.bono_sort : 'name'
  if (bonoSort.value === 'sold') await loadSales()
  loading.value = false
}
onMounted(load)

// --- the order they are sold in (canvas «Ordenar bonos», 15 Dec 2026) ----------
// One choice for the whole clinic, kept on the account: every list a bono is
// sold from shows them so (utils/bonoTemplateOrder). This list shows them in
// the same order, so what is set here is what the front desk sees.

const bonoSort = ref<BonoTemplateSort>('name')
const sales = ref<BonoTemplateSale[] | null>(null)
async function loadSales() {
  if (sales.value) return
  const since = new Date(Date.now() - BONO_TEMPLATE_SALES_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const { data } = await supabase.from('package_purchases').select('package_id, package_name').gte('purchased_at', since)
  sales.value = data ?? []
}
const ordered = computed(() => sortBonoTemplates(packages.value, bonoSort.value, bonoSort.value === 'sold' ? bonoTemplateSales(packages.value, sales.value ?? []) : undefined))
const byHand = computed(() => bonoSort.value === 'custom')
const sortOptions = computed(() => BONO_TEMPLATE_SORTS.map((key) => ({ key, ...bonoTemplateSortLabel(key, t) })))
const sortLabel = computed(() => bonoTemplateSortLabel(bonoSort.value, t).label)

const sortMenuOpen = ref(false)
const sortMenuRoot = ref<HTMLElement | null>(null)
const sortTrigger = ref<HTMLButtonElement | null>(null)
function closeSortMenu(restoreFocus = true) {
  if (!sortMenuOpen.value) return
  sortMenuOpen.value = false
  if (restoreFocus) sortTrigger.value?.focus()
}
function onSortPointerDown(event: PointerEvent) {
  if (sortMenuOpen.value && !sortMenuRoot.value?.contains(event.target as Node)) closeSortMenu(false)
}
function onSortKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeSortMenu()
}
onMounted(() => {
  document.addEventListener('pointerdown', onSortPointerDown)
  document.addEventListener('keydown', onSortKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onSortPointerDown)
  document.removeEventListener('keydown', onSortKeydown)
})

function bonoOrderChanged() {
  invalidateBonoTemplateOrder()
  useBillingTemplates().invalidate()
}

async function chooseSort(next: BonoTemplateSort) {
  closeSortMenu()
  const before = bonoSort.value
  if (next === before) return
  // The first time it goes by hand, it starts from the order on screen, so
  // "Más vendidos" then "Personalizado" is a starting point to adjust, not a
  // jump back to A-Z.
  if (next === 'custom' && packages.value.every((p) => p.position === null)) {
    if (!(await savePositions(ordered.value))) return
  }
  if (next === 'sold') await loadSales()
  bonoSort.value = next
  saveState.value = 'saving'
  const { error } = await supabase.from('accounts').update({ bono_sort: next }).eq('id', store.accountId!)
  if (error) {
    bonoSort.value = before
    saveState.value = 'error'
    showToast(error.message, 'error')
    return
  }
  bonoOrderChanged()
  saveState.value = 'saved'
}

// Every row whose place changed is written; saves go one after another, so
// two quick moves cannot land out of order (as in Settings › Fields).
let positionSaves: Promise<unknown> = Promise.resolve()
async function savePositions(list: PackageRow[]) {
  const changed = list.map((p, i) => ({ p, position: i })).filter(({ p, position }) => p.position !== position)
  if (!changed.length) return true
  for (const { p, position } of changed) p.position = position
  saveState.value = 'saving'
  const save = positionSaves.then(() => Promise.all(changed.map(({ p, position }) => supabase.from('packages').update({ position }).eq('id', p.id))))
  positionSaves = save.catch(() => undefined)
  const results = await save
  const error = results.find((r) => r.error)?.error
  if (error) {
    saveState.value = 'error'
    showToast(error.message, 'error')
    await load()
    return false
  }
  bonoOrderChanged()
  saveState.value = 'saved'
  return true
}
const drag = useDragReorder({
  onMove: (from, to) => {
    const id = ordered.value[from]?.id
    // Moved with ↑ / ↓: the row is re-inserted where it now goes, which takes
    // the focus off its handle, so the next arrow would do nothing.
    const byKeyboard = !!id && (document.activeElement as HTMLElement | null)?.dataset.handleId === id
    void savePositions(moveItem(ordered.value, from, to))
    if (byKeyboard) nextTick(() => document.querySelector<HTMLElement>(`[data-handle-id="${id}"]`)?.focus())
  },
  canMove: () => byHand.value,
})

const centsText = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')
function perSession(p: { session_count: number; price_cents: number }) {
  return p.session_count > 0 ? formatMoney(Math.round(p.price_cents / p.session_count)) : ''
}
const sessionsLabel = (n: number) => (n === 1 ? t('1 session', '1 sesión') : t(`${n} sessions`, `${n} sesiones`))
function optionsOf(p: PackageRow): InstallmentOption[] {
  return readInstallmentOptions(p.installment_options)
}
function optionLabel(o: InstallmentOption) {
  if (!optionIsEven(o)) return t(`${o.installments} plazos: ${optionAmountsText(o, formatMoney)}`, `${o.installments} plazos: ${optionAmountsText(o, formatMoney)}`)
  return t(`${o.installments} plazos of ${formatMoney(optionFirstCents(o))}`, `${o.installments} plazos de ${formatMoney(optionFirstCents(o))}`)
}
// "38,00 € por sesión · o en 3 plazos": plain words, where a pill used to be.
function rowNote(p: PackageRow) {
  const parts = [t(`${perSession(p)} per session`, `${perSession(p)} por sesión`)]
  const opts = optionsOf(p)
  if (opts.length) parts.push(t(`or in ${opts.map((o) => o.installments).join(' or ')} plazos`, `o en ${opts.map((o) => o.installments).join(' o ')} plazos`))
  const rule = readBonoExpiryRule(p)
  if (rule) parts.push(bonoExpiryRuleText(rule, t))
  return parts.join(' · ')
}

// --- the side panel: one bono, saved as it changes ----------------------------

interface Draft {
  id: string | null
  name: string
  sessions: string
  price: string
  concept: string
  // Bonos that expire (20261214161824). Kept apart from the length, so
  // emptying the number to type another does not switch the rule off.
  expires: boolean
  expiryCount: string
  expiryUnit: BonoExpiryUnit
  expiryFrom: BonoExpiryFrom
}
const draft = ref<Draft | null>(null)
const current = computed(() => (draft.value?.id ? (packages.value.find((p) => p.id === draft.value!.id) ?? null) : null))
const formError = ref('')
const creating = ref(false)

function open(p: PackageRow | null) {
  formError.value = ''
  optEditing.value = null
  draft.value = p
    ? { id: p.id, name: p.name, sessions: String(p.session_count), price: centsText(p.price_cents), concept: p.invoice_concept ?? '', ...expiryDraftOf(p) }
    : { id: null, name: '', sessions: '10', price: '', concept: '', expires: false, expiryCount: '12', expiryUnit: 'month', expiryFrom: 'purchase' }
  if (!p) nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="package-name-input"]')?.focus())
}
function closePanel() {
  draft.value = null
}

function expiryDraftOf(p: PackageRow): Pick<Draft, 'expires' | 'expiryCount' | 'expiryUnit' | 'expiryFrom'> {
  const rule = readBonoExpiryRule(p)
  return rule ? { expires: true, expiryCount: String(rule.count), expiryUnit: rule.unit, expiryFrom: rule.from } : { expires: false, expiryCount: '12', expiryUnit: 'month', expiryFrom: 'purchase' }
}

// "Caduca" picked with no length yet starts at 12 months: the commonest
// case, and a number to change rather than a blank to work out.
const draftExpires = computed({
  get: () => draft.value?.expires ?? false,
  set: (on: boolean) => {
    if (!draft.value) return
    draft.value.expires = on
    if (on && draft.value.expiryCount === '') draft.value.expiryCount = '12'
    save()
  },
})
const draftExpiryCount = computed(() => {
  const n = Number.parseInt(draft.value?.expiryCount ?? '', 10)
  return Number.isInteger(n) ? n : 0
})
const draftExpiryValid = computed(() => !draftExpires.value || (draftExpiryCount.value >= 1 && draftExpiryCount.value <= 1000))
// "Vendido hoy, caduca el 14 dic 2027": the rule said as a date.
const draftExpiryExample = computed(() => {
  const d = draft.value
  if (!d || !draftExpires.value || !draftExpiryValid.value) return ''
  if (d.expiryFrom === 'first_session') {
    const length = bonoExpiryLengthText(draftExpiryCount.value, d.expiryUnit, t)
    return t(`It expires ${length} after the first visit that uses it. Until then it has no date.`, `Caduca ${length} después de la primera visita que lo use. Hasta entonces no tiene fecha.`)
  }
  const date = formatShortDateYear(`${addBonoExpiry(bonoLocalToday(), draftExpiryCount.value, d.expiryUnit)}T12:00:00`, lang.value)
  return t(`Sold today, it expires on ${date}. From that day it is no longer offered at checkout.`, `Vendido hoy, caduca el ${date}. Desde ese día deja de ofrecerse en el cobro.`)
})

const draftSessions = computed(() => Number.parseInt(draft.value?.sessions ?? '', 10))
// Empty is not zero: a blank price is refused, a typed 0 is a free bono.
const draftPriceCents = computed(() => parseEurosToCents(draft.value?.price ?? '') ?? Number.NaN)
const draftValid = computed(() => !!draft.value && draft.value.name.trim() !== '' && draftSessions.value > 0 && Number.isFinite(draftPriceCents.value) && draftPriceCents.value >= 0 && draftExpiryValid.value)
const draftPerSession = computed(() => (draftValid.value ? perSession({ session_count: draftSessions.value, price_cents: draftPriceCents.value }) : ''))

function invalidMessage() {
  if (!draftExpiryValid.value) return t('How long it lasts is between 1 and 1000.', 'Lo que dura tiene que estar entre 1 y 1000.')
  return t('A bono needs a name, at least one session and a price.', 'Un bono necesita nombre, al menos una sesión y un precio.')
}

function draftValues() {
  const d = draft.value!
  return {
    name: d.name.trim(),
    session_count: draftSessions.value,
    price_cents: draftPriceCents.value,
    invoice_concept: d.concept.trim() || null,
    expires_after_count: draftExpires.value ? draftExpiryCount.value : null,
    expires_after_unit: draftExpires.value ? d.expiryUnit : null,
    expires_from: d.expiryFrom,
  }
}

async function create() {
  const d = draft.value
  if (!d || d.id) return
  formError.value = ''
  if (!draftValid.value) {
    formError.value = invalidMessage()
    return
  }
  creating.value = true
  const { data, error } = await supabase
    .from('packages')
    .insert({ account_id: store.accountId!, ...draftValues(), installment_options: [] })
    .select('id')
    .single()
  creating.value = false
  if (error) {
    formError.value = error.message
    return
  }
  useBillingTemplates().invalidate()
  await load()
  d.id = data.id
  saveState.value = 'saved'
}

async function write(values: Partial<Omit<PackageRow, 'id'>>) {
  const p = current.value
  if (!p) return false
  saveState.value = 'saving'
  const { error } = await supabase.from('packages').update(values as never).eq('id', p.id)
  if (error) {
    saveState.value = 'error'
    formError.value = error.message
    return false
  }
  Object.assign(p, values)
  useBillingTemplates().invalidate()
  saveState.value = 'saved'
  return true
}

// An existing one saves as each field is left.
async function save() {
  const p = current.value
  if (!p || !draft.value) return
  formError.value = ''
  if (!draftValid.value) {
    formError.value = invalidMessage()
    return
  }
  const v = draftValues()
  if (
    v.name === p.name &&
    v.session_count === p.session_count &&
    v.price_cents === p.price_cents &&
    v.invoice_concept === p.invoice_concept &&
    v.expires_after_count === p.expires_after_count &&
    v.expires_after_unit === p.expires_after_unit &&
    v.expires_from === p.expires_from
  )
    return
  await write(v)
}

const removing = ref(false)
async function remove() {
  const p = current.value
  if (!p) return
  removing.value = true
  const { error } = await supabase.from('packages').delete().eq('id', p.id)
  removing.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  closePanel()
  useBillingTemplates().invalidate()
  await load()
}

// --- paying in plazos: each option edited in its own row, ✓ saves it ------------

const optEditing = ref<number | 'new' | null>(null)
const optDraft = ref<BonoOptionDraft>({ installments: '2', amount: '', uneven: false, amounts: [] })
const optError = ref('')

function parseOption(o: BonoOptionDraft): InstallmentOption {
  const installments = Number(o.installments)
  const count = Number.isInteger(installments) && installments >= 2 && installments <= 24 ? installments : 0
  const amountsCents = o.uneven ? o.amounts.map((a) => parseEurosToCents(a) ?? Number.NaN) : Array.from({ length: count }, () => parseEurosToCents(o.amount) ?? Number.NaN)
  return { installments, amountsCents }
}
function startAddOption() {
  const p = current.value
  if (!p) return
  const used = new Set(optionsOf(p).map((o) => o.installments))
  let next = 2
  while (used.has(next) && next < 24) next++
  // Starts at the up-front price split evenly: the commonest case, and a
  // number to change rather than a blank to work out.
  const amount = p.price_cents > 0 ? centsText(Math.round(p.price_cents / next)) : ''
  optDraft.value = { installments: String(next), amount, uneven: false, amounts: [] }
  optError.value = ''
  optEditing.value = 'new'
}
function startEditOption(i: number) {
  const p = current.value
  if (!p) return
  const o = optionsOf(p)[i]!
  optDraft.value = { installments: String(o.installments), amount: centsText(optionFirstCents(o)), uneven: !optionIsEven(o), amounts: o.amountsCents.map(centsText) }
  optError.value = ''
  optEditing.value = i
}

async function saveOption() {
  const p = current.value
  if (!p || optEditing.value === null) return
  optError.value = ''
  const o = parseOption(optDraft.value)
  if (!Number.isInteger(o.installments) || o.installments < 2 || o.installments > 24) {
    optError.value = t('Each option is between 2 and 24 plazos.', 'Cada opción es de 2 a 24 plazos.')
    return
  }
  if (o.amountsCents.length !== o.installments || o.amountsCents.some((c) => !Number.isFinite(c) || c <= 0)) {
    optError.value = t('Each option needs what one plazo costs.', 'Cada opción necesita el importe de cada plazo.')
    return
  }
  const others = optionsOf(p).filter((_, i) => i !== optEditing.value)
  if (others.some((x) => x.installments === o.installments)) {
    optError.value = t('Two options have the same number of plazos.', 'Hay dos opciones con el mismo número de plazos.')
    return
  }
  const next = [...others, o].sort((a, b) => a.installments - b.installments)
  if (await write({ installment_options: writeInstallmentOptions(next) })) optEditing.value = null
}

async function removeOption(i: number) {
  const p = current.value
  if (!p) return
  optEditing.value = null
  await write({ installment_options: writeInstallmentOptions(optionsOf(p).filter((_, j) => j !== i)) })
}

const input = 'h-9 touch:h-11 w-full min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const fieldRow = 'flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line-row py-2 text-[14px]'
const fieldLabel = 'flex w-[150px] shrink-0 items-center gap-1 text-ink-500'
const h3 = 'flex flex-1 items-center gap-1 text-[15px] font-medium text-ink-900'
const ghostBtn = 'inline-flex h-[34px] items-center gap-1.5 rounded-ctl px-2.5 text-[14px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40 touch:h-11'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40'
const grid = 'grid grid-cols-[minmax(0,1fr)_28px] items-center gap-x-4 sm:grid-cols-[minmax(0,1fr)_190px_250px_28px]'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Bonos', 'Bonos')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[920px] flex-1 flex-col" data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Bonos', 'Bonos') }}</h2>
              <UiHelpIcon
                :text="t(
                  'Session bundles you sell to patients. Changing or removing a bono only affects future sales: those already sold keep their sessions, price, plazos and expiry date.',
                  'Paquetes de sesiones que vendes a los pacientes. Cambiar o eliminar un bono solo afecta a las ventas futuras: los ya vendidos conservan sesiones, precio, plazos y fecha de caducidad.',
                )"
              />
            </div>
            <div v-if="packages.length > 1" ref="sortMenuRoot" class="relative">
              <button
                ref="sortTrigger"
                type="button"
                data-cy="package-sort"
                aria-haspopup="menu"
                :aria-expanded="sortMenuOpen"
                class="inline-flex h-9 items-center gap-2 rounded-ctl border border-line bg-surface px-3 text-[13.5px] text-ink-900 hover:bg-surface-subtle touch:h-11"
                @click.stop="sortMenuOpen = !sortMenuOpen"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" /></svg>
                <span><span class="text-ink-muted">{{ t('Order:', 'Orden:') }}</span> {{ sortLabel }}</span>
              </button>
              <div v-if="sortMenuOpen" role="menu" :aria-label="t('Order of the bonos', 'Orden de los bonos')" data-cy="package-sort-menu" class="absolute right-0 top-full z-20 mt-1 w-[290px] rounded-card border border-line bg-surface p-1.5 shadow-popover">
                <button
                  v-for="o in sortOptions"
                  :key="o.key"
                  type="button"
                  role="menuitemradio"
                  :aria-checked="o.key === bonoSort"
                  :data-cy="`package-sort-${o.key}`"
                  class="flex w-full items-start gap-2.5 rounded-ctl px-2.5 py-2 text-left outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle touch:py-3"
                  @click="chooseSort(o.key)"
                >
                  <span class="flex h-[18px] w-4 shrink-0 items-center">
                    <svg v-if="o.key === bonoSort" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="text-ink-900" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
                  </span>
                  <span class="flex flex-col gap-0.5">
                    <span class="text-[13.5px] text-ink-900">{{ o.label }}</span>
                    <span v-if="o.hint" class="text-[12px] text-ink-muted">{{ o.hint }}</span>
                  </span>
                </button>
                <p class="mx-1 mt-1.5 border-t border-line-row px-1.5 pb-1 pt-2.5 text-[12px] leading-snug text-ink-muted">
                  {{ t('The order they are offered in when selling a bono, for the whole team.', 'Es el orden en que salen al vender un bono, para todo el equipo.') }}
                </p>
              </div>
            </div>
            <UiBtn variant="primary" data-cy="package-add" @click="open(null)">{{ t('New bono', 'Nuevo bono') }}</UiBtn>
          </header>
          <p v-if="byHand && packages.length > 1" class="mt-1.5 text-[13px] text-ink-muted" data-cy="package-sort-hint">
            {{ t('Drag a row by its handle to move it. ↑ and ↓ on the handle work too.', 'Arrastra una fila por el asa para moverla. Con el asa seleccionada, ↑ y ↓ también la mueven.') }}
          </p>

          <section :aria-label="t('Bonos', 'Bonos')" class="mt-6">
            <div :class="[grid, byHand ? 'pl-9' : '']" class="pb-2.5 text-[13px] text-ink-500 max-sm:hidden">
              <span>{{ t('Name', 'Nombre') }}</span>
              <span>{{ t('Sessions and price', 'Sesiones y precio') }}</span>
              <span />
              <span />
            </div>
            <template v-if="loading">
              <div v-for="i in 3" :key="i" class="flex min-h-[56px] items-center border-t border-line-row" aria-hidden="true"><UiSkeleton class="h-4 w-full max-w-[420px] rounded-ctlSm" /></div>
            </template>
            <p v-else-if="!packages.length" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted" data-cy="packages-empty">
              {{ t('No bonos yet. Create the first one to sell it from a patient\'s Billing tab.', 'Todavía no hay bonos. Crea el primero para venderlo desde la pestaña Facturación del paciente.') }}
            </p>
            <div
              v-for="(p, i) in loading ? [] : ordered"
              :key="p.id"
              class="relative flex items-stretch border-t border-line-row"
              :class="drag.dragIndex.value === i ? 'opacity-40' : ''"
              data-cy="package-item"
              v-bind="byHand ? drag.rowBindings(p.id, i) : {}"
            >
              <span v-if="byHand && drag.dropLine(i)" class="pointer-events-none absolute inset-x-0 h-0.5 bg-ink-900" :class="drag.dropLine(i) === 'below' ? '-bottom-px' : '-top-px'" aria-hidden="true" />
              <button
                v-if="byHand"
                type="button"
                data-cy="package-drag-handle"
                :data-handle-id="p.id"
                class="flex w-9 shrink-0 cursor-grab items-center justify-center text-ink-faint active:cursor-grabbing hover:text-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink-900"
                :title="t('Drag to reorder', 'Arrastra para cambiar el orden')"
                :aria-label="t(`Move ${p.name} (↑ ↓)`, `Mover ${p.name} (↑ ↓)`)"
                v-bind="drag.handleBindings(p.id, i, ordered.length)"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
              </button>
              <div
                role="button"
                tabindex="0"
                :class="[grid, draft?.id === p.id ? 'bg-surface-subtle' : '']"
                class="min-h-[56px] min-w-0 flex-1 cursor-pointer py-1.5 text-[14.5px] hover:bg-surface-subtle focus-visible:bg-surface-subtle focus-visible:outline-none"
                draggable="false"
                data-cy="package-row"
                :aria-label="t(`Open ${p.name}`, `Abrir ${p.name}`)"
                @click="open(p)"
                @keydown.enter="open(p)"
              >
                <span class="flex min-w-0 flex-col">
                  <span class="truncate text-ink-900" data-cy="package-name">{{ p.name }}</span>
                  <span class="text-[13px] text-ink-500 sm:hidden">{{ sessionsLabel(p.session_count) }} · {{ formatMoney(p.price_cents) }}</span>
                </span>
                <span class="tabular-nums text-ink-900 max-sm:hidden" data-cy="package-price">{{ sessionsLabel(p.session_count) }} · {{ formatMoney(p.price_cents) }}</span>
                <span class="text-[13.5px] text-ink-500 max-sm:hidden" data-cy="package-note">{{ rowNote(p) }}</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="justify-self-end text-ink-faint3" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </div>
            </div>
            <div class="border-t border-line-row" />
          </section>
        </div>
      </div>
    </div>

    <!-- One bono, saved as it changes -->
    <SettingsSidePanel v-if="draft" :title="draft.id ? (current?.name ?? draft.name) : t('New bono', 'Nuevo bono')" cy="package-form" @close="closePanel">
      <template v-if="current" #actions>
        <UiMenu :name="current.name" cy="package-more" :items="[{ label: t('Remove bono', 'Eliminar bono'), action: remove, danger: true, cy: 'package-remove' }]" />
      </template>

      <section aria-labelledby="h-bono">
        <div class="flex items-center pb-2"><h3 id="h-bono" :class="h3">{{ t('Bono', 'Bono') }}</h3></div>
        <label :class="fieldRow">
          <span :class="fieldLabel">{{ t('Name', 'Nombre') }}</span>
          <input v-model="draft.name" data-cy="package-name-input" type="text" placeholder="Bono 10 sesiones" :class="[input, 'flex-1']" @change="save" @keydown.enter.prevent="draft.id ? save() : create()" />
        </label>
        <label :class="fieldRow">
          <span :class="fieldLabel">{{ t('Sessions', 'Sesiones') }}</span>
          <input v-model="draft.sessions" data-cy="package-sessions-input" type="number" min="1" inputmode="numeric" :class="[input, '!w-[110px] text-right']" @change="save" />
        </label>
        <label :class="fieldRow">
          <span :class="fieldLabel">{{ t('Price', 'Precio') }}</span>
          <span class="flex items-center gap-2 text-[13px] text-ink-500" data-cy="package-per-session">
            <input v-model="draft.price" data-cy="package-price-input" type="text" inputmode="decimal" placeholder="300,00" :class="[input, '!w-[110px] text-right']" @change="save" />
            {{ currencySymbol() }}<template v-if="draftPerSession"> · {{ t(`${draftPerSession} per session`, `${draftPerSession} por sesión`) }}</template>
          </span>
        </label>
        <div :class="fieldRow">
          <label for="package-concept" :class="fieldLabel">
            {{ t('Concept on the factura', 'Concepto en la factura') }}
            <UiHelpIcon :text="t('What the factura line says. Empty: the name. Applies to new facturas.', 'Lo que dice la línea de la factura. Vacío: el nombre. Vale para las facturas nuevas.')" />
          </label>
          <input id="package-concept" v-model="draft.concept" data-cy="package-invoice-concept-input" type="text" maxlength="300" :placeholder="draft.name || 'Bono 10 sesiones'" :class="[input, 'min-w-[200px] flex-1']" @change="save" />
        </div>
        <!-- Bonos that expire: the rule, and the date it gives a bono sold today. -->
        <div :class="fieldRow" class="!items-start !py-3" data-cy="package-expiry">
          <label for="package-expiry" :class="fieldLabel" class="min-h-9">{{ t('Expiry', 'Caducidad') }}</label>
          <div class="flex min-w-0 flex-1 flex-col gap-3">
            <select id="package-expiry" v-model="draftExpires" data-cy="package-expiry-select" :class="[input, '!w-auto self-start pr-8']">
              <option :value="false">{{ t('Does not expire', 'No caduca') }}</option>
              <option :value="true">{{ t('Expires', 'Caduca') }}</option>
            </select>
            <template v-if="draftExpires">
              <span class="flex flex-wrap items-center gap-2 text-ink-500">
                {{ t('after', 'a los') }}
                <input v-model="draft.expiryCount" data-cy="package-expiry-count" type="number" min="1" max="1000" inputmode="numeric" :aria-label="t('How long it lasts', 'Cuánto dura')" :class="[input, '!w-[76px] text-right']" @change="save" />
                <select v-model="draft.expiryUnit" data-cy="package-expiry-unit" :aria-label="t('Unit', 'Unidad')" :class="[input, '!w-auto pr-8']" @change="save">
                  <option value="day">{{ t('days', 'días') }}</option>
                  <option value="week">{{ t('weeks', 'semanas') }}</option>
                  <option value="month">{{ t('months', 'meses') }}</option>
                  <option value="year">{{ t('years', 'años') }}</option>
                </select>
              </span>
              <fieldset class="flex flex-col gap-1">
                <legend class="pb-1 text-[13px] text-ink-500">{{ t('counted from', 'contados desde') }}</legend>
                <label class="flex min-h-8 cursor-pointer items-center gap-2.5 text-ink-900 touch:min-h-11">
                  <input v-model="draft.expiryFrom" type="radio" value="purchase" data-cy="package-expiry-from-purchase" class="h-4 w-4 accent-brand" @change="save" />
                  {{ t('the purchase', 'la compra') }}
                </label>
                <label class="flex min-h-8 cursor-pointer items-center gap-2.5 text-ink-900 touch:min-h-11">
                  <input v-model="draft.expiryFrom" type="radio" value="first_session" data-cy="package-expiry-from-first" class="h-4 w-4 accent-brand" @change="save" />
                  {{ t('the first session', 'la primera sesión') }}
                </label>
              </fieldset>
              <p v-if="draftExpiryExample" class="text-[13px] leading-snug text-ink-500" data-cy="package-expiry-example">{{ draftExpiryExample }}</p>
            </template>
            <p v-else class="text-[13px] text-ink-500">{{ t('It can be used until its sessions are spent.', 'Se puede usar hasta gastar las sesiones.') }}</p>
          </div>
        </div>
        <div class="border-t border-line-row" />
      </section>

      <section v-if="current" aria-labelledby="h-plazos">
        <div class="flex items-center gap-1 pb-2">
          <h3 id="h-plazos" :class="h3">
            {{ t('Paying in plazos', 'Pago en plazos') }}
            <UiHelpIcon :text="t('Optional. Each option has its own price, which can add up to more than paying at once.', 'Opcional. Cada opción tiene su precio, que puede sumar más que pagar de una vez.')" />
          </h3>
          <button type="button" :class="ghostBtn" data-cy="package-option-add" :disabled="optionsOf(current).length >= 12 || optEditing !== null" @click="startAddOption">{{ t('Add option', 'Añadir opción') }}</button>
        </div>

        <template v-for="(o, i) in optionsOf(current)" :key="o.installments">
          <div v-if="optEditing !== i" :class="fieldRow" data-cy="package-installment-option">
            <span class="flex-1 text-ink-900">{{ optionLabel(o) }} <span class="text-[13px] text-ink-500">· {{ t(`${formatMoney(optionTotalCents(o))} in all`, `${formatMoney(optionTotalCents(o))} en total`) }}</span></span>
            <span class="flex">
              <button type="button" :class="iconBtn" data-cy="package-option-edit" :aria-label="t('Edit option', 'Editar opción')" :title="t('Edit', 'Editar')" @click="startEditOption(i)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
              </button>
              <button type="button" :class="iconBtn" data-cy="package-option-remove" :aria-label="t('Remove option', 'Quitar opción')" :title="t('Remove', 'Quitar')" @click="removeOption(i)">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
              </button>
            </span>
          </div>
          <SettingsBonoOptionEditor v-else v-model="optDraft" @save="saveOption" @cancel="optEditing = null" />
        </template>

        <!-- A new option, in a row of its own under the others. -->
        <SettingsBonoOptionEditor v-if="optEditing === 'new'" v-model="optDraft" @save="saveOption" @cancel="optEditing = null" />
        <p v-if="!optionsOf(current).length && optEditing !== 'new'" class="border-t border-line-row py-3 text-[13.5px] text-ink-500">{{ t('Paid at once only.', 'Solo pago de una vez.') }}</p>
        <p v-if="optError" role="alert" class="pt-1 text-[13px] text-danger-text" data-cy="package-option-error">{{ optError }}</p>
        <div class="border-t border-line-row" />
      </section>

      <p v-if="formError" role="alert" class="text-[13px] text-danger-text" data-cy="package-error">{{ formError }}</p>
      <div v-if="!draft.id" class="flex items-center gap-2">
        <UiBtn type="button" variant="primary" data-cy="package-save" :disabled="creating" @click="create">{{ creating ? t('Creating…', 'Creando…') : t('Create bono', 'Crear bono') }}</UiBtn>
        <UiBtn type="button" @click="closePanel">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      </div>
      <p v-if="removing" class="text-[13px] text-ink-500">{{ t('Removing…', 'Eliminando…') }}</p>
      <SettingsSaveState :state="saveState" />
    </SettingsSidePanel>

    <SettingsSaveState v-if="!draft" :state="saveState" />
  </div>
</template>
