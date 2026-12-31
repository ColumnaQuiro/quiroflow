<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { moveItem, parseEurosToCents } from '~/utils/appointmentTypes'
import { PERIOD_OPTIONS, periodLabel } from '~/utils/membershipPeriod'

// Membership plan templates. Starting a patient on a plan copies its name and
// price into patient_memberships, so editing or removing a plan here changes
// what is offered from now on and leaves everyone already on it as they were.
// patient_memberships.membership_id is `on delete set null` for the same
// reason.
//
// «Lujo y simplicidad» (Ajustes 5 · Lo que vendes, 11 Dec 2026): the plans in
// rows and each in a side panel that saves itself. No member counts or
// monthly figures any more: those are Informes › Membresías'.

interface PlanRow {
  id: string
  name: string
  price_cents: number
  billing_interval: string
  billing_interval_count: number
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const plans = ref<PlanRow[]>([])
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

async function load() {
  const { data } = await supabase.from('memberships').select('id, name, price_cents, billing_interval, billing_interval_count').order('sort_order').order('name')
  plans.value = data ?? []
  loading.value = false
}
onMounted(load)

// --- Order --------------------------------------------------------------------
// Dragged by the handle, or ↑/↓ on it. Saved at once, as one statement, and put
// back if the database refuses it.
const reordering = ref(false)
async function applyOrder(next: PlanRow[]) {
  const before = plans.value
  plans.value = next
  reordering.value = true
  saveState.value = 'saving'
  const { error } = await supabase.rpc('reorder_memberships', { p_ids: next.map((p) => p.id) })
  reordering.value = false
  if (error) {
    plans.value = before
    saveState.value = 'error'
    showToast(t(`The new order was not saved: ${error.message}`, `No se ha guardado el nuevo orden: ${error.message}`), 'error', 8000)
    return
  }
  saveState.value = 'saved'
  useBillingTemplates().invalidate()
}
const canReorder = computed(() => plans.value.length > 1)
const drag = useDragReorder({
  onMove: (from, to) => {
    const id = plans.value[from]?.id
    // Moved with ↑ / ↓: the row is re-inserted where it now goes, which takes
    // the focus off its handle, so the next arrow would do nothing.
    const byKeyboard = !!id && (document.activeElement as HTMLElement | null)?.dataset.handleId === id
    void applyOrder(moveItem(plans.value, from, to))
    if (byKeyboard) nextTick(() => document.querySelector<HTMLElement>(`[data-handle-id="${id}"]`)?.focus())
  },
  canMove: () => !reordering.value,
})

const centsText = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')
function periodKey(p: { billing_interval: string; billing_interval_count: number }) {
  return `${p.billing_interval}-${p.billing_interval_count}`
}
function optionLabel(o: { interval: string; count: number }) {
  const label = periodLabel({ billing_interval: o.interval, billing_interval_count: o.count }, t)
  return o.count === 1 ? label.charAt(0).toUpperCase() + label.slice(1) : label
}

// --- the side panel: one plan, saved as it changes ----------------------------

interface Draft {
  id: string | null
  name: string
  price: string
  period: string
}
const draft = ref<Draft | null>(null)
const current = computed(() => (draft.value?.id ? (plans.value.find((p) => p.id === draft.value!.id) ?? null) : null))
const formError = ref('')
const creating = ref(false)

// A plan stored with a period the list does not offer still shows, and saves, as itself.
const periodOptions = computed(() => {
  const opts = PERIOD_OPTIONS.map((o) => ({ key: o.key, interval: o.interval as string, count: o.count }))
  const p = current.value
  if (p && !opts.some((o) => o.key === periodKey(p))) opts.push({ key: periodKey(p), interval: p.billing_interval, count: p.billing_interval_count })
  return opts
})

function open(p: PlanRow | null) {
  formError.value = ''
  draft.value = p ? { id: p.id, name: p.name, price: centsText(p.price_cents), period: periodKey(p) } : { id: null, name: '', price: '', period: 'month-1' }
  if (!p) nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="membership-name-input"]')?.focus())
}
function closePanel() {
  draft.value = null
}

// What the draft says, checked; null when it cannot be saved (formError says why).
function draftValues() {
  const d = draft.value!
  const name = d.name.trim()
  // Empty is not zero: a blank price is refused, a typed 0 is a free plan.
  const cents = parseEurosToCents(d.price) ?? Number.NaN
  if (!name || !Number.isFinite(cents) || cents < 0) {
    formError.value = t('A plan needs a name and a price.', 'Un plan necesita nombre y precio.')
    return null
  }
  const period = periodOptions.value.find((o) => o.key === d.period) ?? periodOptions.value[1]!
  return { name, price_cents: cents, billing_interval: period.interval, billing_interval_count: period.count }
}

async function create() {
  const d = draft.value
  if (!d || d.id) return
  formError.value = ''
  const values = draftValues()
  if (!values) return
  creating.value = true
  const { data, error } = await supabase
    .from('memberships')
    .insert({ account_id: store.accountId!, ...values })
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

// An existing one saves as each field is left.
async function save() {
  const p = current.value
  if (!p || !draft.value) return
  formError.value = ''
  const values = draftValues()
  if (!values) return
  if (values.name === p.name && values.price_cents === p.price_cents && periodKey(values) === periodKey(p)) return
  saveState.value = 'saving'
  const { error } = await supabase.from('memberships').update(values).eq('id', p.id)
  if (error) {
    saveState.value = 'error'
    formError.value = error.message
    return
  }
  Object.assign(p, values)
  useBillingTemplates().invalidate()
  saveState.value = 'saved'
}

async function remove() {
  const p = current.value
  if (!p) return
  const { error } = await supabase.from('memberships').delete().eq('id', p.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  closePanel()
  useBillingTemplates().invalidate()
  await load()
}

const fieldRow = 'flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line-row py-2 text-[14px]'
const fieldLabel = 'flex w-[150px] shrink-0 items-center gap-1 text-ink-500'
const grid = 'grid grid-cols-[28px_minmax(0,1fr)_auto_28px] items-center gap-x-3 sm:grid-cols-[28px_minmax(0,1fr)_220px_28px]'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Memberships', 'Membresías')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col" data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Memberships', 'Membresías') }}</h2>
              <UiHelpIcon
                :text="t(
                  'Recurring plans patients sign up to. Changing or removing a plan only affects those who join from now on; those already on it keep their price.',
                  'Planes recurrentes a los que se apuntan los pacientes. Cambiar o eliminar un plan solo afecta a quienes se apunten desde ahora; quienes ya lo tienen conservan su precio.',
                )"
              />
            </div>
            <UiBtn variant="primary" data-cy="membership-add" @click="open(null)">{{ t('New plan', 'Nuevo plan') }}</UiBtn>
          </header>

          <section :aria-label="t('Plans', 'Planes')" class="mt-6">
            <div :class="grid" class="pb-2.5 text-[13px] text-ink-500">
              <span />
              <span>{{ t('Plan', 'Plan') }}</span>
              <span>{{ t('Price', 'Precio') }}</span>
              <span />
            </div>
            <template v-if="loading">
              <div v-for="i in 3" :key="i" class="flex min-h-[56px] items-center border-t border-line-row" aria-hidden="true"><UiSkeleton class="h-4 w-full max-w-[360px] rounded-ctlSm" /></div>
            </template>
            <p v-else-if="!plans.length" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted" data-cy="memberships-empty">{{ t('No membership plans yet.', 'Todavía no hay planes de membresía.') }}</p>
            <!-- In a box of their own: the drag reads the rows' siblings. -->
            <div v-else>
              <div
                v-for="(p, i) in plans"
                :key="p.id"
                v-bind="drag.rowBindings(i)"
                role="button"
                tabindex="0"
                :class="[grid, draft?.id === p.id ? 'bg-surface-subtle' : '']"
                class="min-h-[56px] cursor-pointer border-t border-line-row py-1.5 text-[14.5px] hover:bg-surface-subtle focus-visible:bg-surface-subtle focus-visible:outline-none"
                data-cy="membership-row"
                :aria-label="t(`Open ${p.name}`, `Abrir ${p.name}`)"
                @click="open(p)"
                @keydown.enter="open(p)"
              >
                <!-- ui-primitives-ok: a drag handle, not an action -->
                <button
                  v-if="canReorder"
                  type="button"
                  class="flex h-9 w-7 cursor-grab items-center justify-center rounded-ctlSm text-ink-faint hover:text-ink-600 active:cursor-grabbing touch:h-11"
                  data-cy="membership-drag-handle"
                  :data-handle-id="p.id"
                  :aria-label="t(`Move ${p.name}: drag, or use the up and down arrow keys`, `Mover ${p.name}: arrastra, o usa las flechas arriba y abajo`)"
                  :title="t('Drag to reorder', 'Arrastra para cambiar el orden')"
                  v-bind="drag.handleBindings(i, plans.length)"
                  @click.stop
                  @keydown.enter.stop
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
                </button>
                <span v-else />
                <span class="truncate text-ink-900" data-cy="membership-name">{{ p.name }}</span>
                <span class="tabular-nums text-ink-900" data-cy="membership-price">{{ formatMoney(p.price_cents) }} / {{ periodLabel(p, t) }}</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="justify-self-end text-ink-faint3" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </div>
            </div>
            <div class="border-t border-line-row" />
          </section>
        </div>
      </div>
    </div>

    <!-- One plan, saved as it changes -->
    <SettingsSidePanel v-if="draft" :title="draft.id ? (current?.name ?? draft.name) : t('New plan', 'Nuevo plan')" cy="membership-form" @close="closePanel">
      <template v-if="current" #actions>
        <UiMenu :name="current.name" cy="membership-more" :items="[{ label: t('Stop offering', 'Dejar de ofrecer'), action: remove, danger: true, cy: 'membership-remove' }]" />
      </template>

      <section aria-labelledby="h-plan">
        <div class="flex items-center pb-2"><h3 id="h-plan" class="flex-1 text-[15px] font-medium text-ink-900">{{ t('Plan', 'Plan') }}</h3></div>
        <label :class="fieldRow">
          <span :class="fieldLabel">{{ t('Name', 'Nombre') }}</span>
          <UiInput v-model="draft.name" data-cy="membership-name-input" type="text" :placeholder="t('E.g. Monthly maintenance', 'Ej. Mantenimiento mensual')" class="min-w-0 flex-1" @change="save" @keydown.enter.prevent="draft.id ? save() : create()" />
        </label>
        <label :class="fieldRow">
          <span :class="fieldLabel">{{ t('Price', 'Precio') }}</span>
          <span class="flex items-center gap-2 text-[13px] text-ink-500">
            <UiInput v-model="draft.price" data-cy="membership-price-input" type="text" inputmode="decimal" placeholder="49,00" class="min-w-0 w-[110px] text-right" @change="save" />{{ currencySymbol() }}
          </span>
        </label>
        <label :class="fieldRow">
          <span :class="fieldLabel">{{ t('Charged every', 'Se cobra cada') }}</span>
          <UiSelect v-model="draft.period" data-cy="membership-period-input" class="min-w-0 w-[180px]" @change="save">
            <option v-for="o in periodOptions" :key="o.key" :value="o.key">{{ optionLabel(o) }}</option>
          </UiSelect>
        </label>
        <div class="border-t border-line-row" />
      </section>

      <p v-if="formError" role="alert" class="text-[13px] text-danger-text" data-cy="membership-error">{{ formError }}</p>
      <div v-if="!draft.id" class="flex items-center gap-2">
        <UiBtn type="button" variant="primary" data-cy="membership-save" :disabled="creating" @click="create">{{ creating ? t('Creating…', 'Creando…') : t('Create plan', 'Crear plan') }}</UiBtn>
        <UiBtn type="button" @click="closePanel">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      </div>
      <SettingsSaveState :state="saveState" />
    </SettingsSidePanel>

    <SettingsSaveState v-if="!draft" :state="saveState" />
  </div>
</template>
