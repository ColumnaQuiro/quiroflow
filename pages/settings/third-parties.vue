<script setup lang="ts">
import type { Tables, TablesUpdate } from '~/types/database.types'
import { formatMoney } from '~/utils/money'
import { THIRD_PARTY_KINDS, eurosToCents, thirdPartyKindLabel, type ThirdPartyKind } from '~/utils/thirdParties'

// Insurers (mutuas), medico-legal schemes and companies the clinic bills on a
// patient's behalf (20261023093754). A third party that patients are covered
// by, or that has been charged, is retired rather than deleted -- the
// database refuses the delete, and the statement of a past month still has to
// name it.
//
// Rates are optional: what this third party pays for a type of visit, and the
// copago the patient adds. They only fill in the amounts when a visit is
// charged; both can be changed there.
//
// «Lujo y simplicidad» (canvas 2, 11 Dec 2026): a table, and each one opens in
// a side panel that saves as it is changed. A new one is created with its
// name, then behaves the same.

type ThirdParty = Tables<'third_parties'>
type Rate = Tables<'third_party_rates'>

const supabase = useSupabaseClient()

const typeDir = useAppointmentTypeDirectory()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const thirdParties = ref<ThirdParty[]>([])
const rates = ref<Rate[]>([])
const types = ref<{ id: string; name: string; default_price_cents: number }[]>([])
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

async function load() {
  const [{ data: tps }, { data: rs }, { data: ats }] = await Promise.all([
    supabase.from('third_parties').select('*').order('name'),
    supabase.from('third_party_rates').select('*'),
    typeDir.read('active'),
  ])
  thirdParties.value = tps ?? []
  rates.value = rs ?? []
  types.value = ats ?? []
  loading.value = false
}
onMounted(load)

const tab = ref<'active' | 'retired'>('active')
const active = computed(() => thirdParties.value.filter((tp) => tp.active))
const retired = computed(() => thirdParties.value.filter((tp) => !tp.active))
const shown = computed(() => (tab.value === 'active' ? active.value : retired.value))
const ratesFor = (id: string) => rates.value.filter((r) => r.third_party_id === id)
const typeName = (id: string) => types.value.find((ty) => ty.id === id)?.name ?? '—'
function ratesLabel(id: string) {
  const n = ratesFor(id).length
  if (n === 0) return t('No rates', 'Sin tarifas')
  return n === 1 ? t('1 rate', '1 tarifa') : t(`${n} rates`, `${n} tarifas`)
}

// --- the side panel ----------------------------------------------------------------

interface Draft {
  id: string | null
  name: string
  kind: ThirdPartyKind
  tax_id: string
  address: string
  email: string
  phone: string
  contact_name: string
  notes: string
}
const blank = (): Draft => ({ id: null, name: '', kind: 'insurer', tax_id: '', address: '', email: '', phone: '', contact_name: '', notes: '' })
const draft = ref<Draft | null>(null)
const creating = ref(false)
const formError = ref('')
const current = computed(() => (draft.value?.id ? (thirdParties.value.find((tp) => tp.id === draft.value!.id) ?? null) : null))

function open(tp: ThirdParty | null) {
  formError.value = ''
  retireOpen.value = false
  draft.value = tp
    ? {
        id: tp.id,
        name: tp.name,
        kind: tp.kind as ThirdPartyKind,
        tax_id: tp.tax_id ?? '',
        address: tp.address ?? '',
        email: tp.email ?? '',
        phone: tp.phone ?? '',
        contact_name: tp.contact_name ?? '',
        notes: tp.notes ?? '',
      }
    : blank()
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="tp-name"]')?.focus())
}
function closePanel() {
  draft.value = null
}

const FIELDS = ['name', 'kind', 'tax_id', 'address', 'email', 'phone', 'contact_name', 'notes'] as const
type Field = (typeof FIELDS)[number]

const nameTaken = (error: { code?: string; message: string }) =>
  error.code === '23505' ? t('There is already a third party with that name.', 'Ya hay un tercero con ese nombre.') : error.message

async function create() {
  const d = draft.value
  if (!d || d.id) return
  formError.value = ''
  if (!d.name.trim()) {
    formError.value = t('A name is required.', 'El nombre es obligatorio.')
    return
  }
  creating.value = true
  const row = Object.fromEntries(FIELDS.map((f) => [f, f === 'kind' ? d.kind : d[f].trim() || null])) as Record<Field, string | null>
  const { data, error } = await supabase
    .from('third_parties')
    .insert({ ...row, name: d.name.trim(), kind: d.kind, account_id: store.accountId! })
    .select('id')
    .single()
  creating.value = false
  if (error) {
    formError.value = nameTaken(error)
    return
  }
  await load()
  d.id = data.id
  saveState.value = 'saved'
}

// An existing one saves each field as it is left.
async function saveField(field: Field) {
  const d = draft.value
  const tp = current.value
  if (!d?.id || !tp) return
  formError.value = ''
  const value = field === 'kind' ? d.kind : d[field].trim() || null
  if (field === 'name' && !value) {
    formError.value = t('A name is required.', 'El nombre es obligatorio.')
    d.name = tp.name
    return
  }
  if ((tp[field] ?? null) === value) return
  saveState.value = 'saving'
  const { error } = await supabase.from('third_parties').update({ [field]: value } as TablesUpdate<'third_parties'>).eq('id', d.id)
  if (error) {
    saveState.value = 'error'
    formError.value = nameTaken(error)
    return
  }
  ;(tp as Record<string, unknown>)[field] = value
  saveState.value = 'saved'
}

// --- retire, use again, delete -------------------------------------------------------
const retireOpen = ref(false)
async function setActive(tp: ThirdParty, value: boolean) {
  saveState.value = 'saving'
  const { error } = await supabase.from('third_parties').update({ active: value }).eq('id', tp.id)
  if (error) {
    saveState.value = 'error'
    showToast(error.message, 'error')
    return
  }
  tp.active = value
  retireOpen.value = false
  saveState.value = 'saved'
  closePanel()
}

async function remove(tp: ThirdParty) {
  const { error } = await supabase.from('third_parties').delete().eq('id', tp.id)
  if (error) {
    // 23503: patients are covered by it, or it has been charged.
    showToast(
      error.code === '23503'
        ? t('It is in use by patients or charges. Retire it instead.', 'Lo usan pacientes o cargos. Retíralo en su lugar.')
        : error.message,
      'error',
    )
    return
  }
  closePanel()
  await load()
}

// --- rates ---------------------------------------------------------------------------
const rateTypeId = ref('')
const ratePays = ref('')
const rateCopay = ref('')
const addingRate = ref(false)

async function addRate(tp: ThirdParty) {
  const pays = eurosToCents(ratePays.value)
  const copay = eurosToCents(rateCopay.value) ?? 0
  if (!rateTypeId.value || pays === null || pays < 0 || copay < 0) return
  const { error } = await supabase
    .from('third_party_rates')
    .upsert({ account_id: store.accountId!, third_party_id: tp.id, appointment_type_id: rateTypeId.value, pays_cents: pays, copay_cents: copay }, { onConflict: 'third_party_id,appointment_type_id' })
  if (error) return showToast(error.message, 'error')
  rateTypeId.value = ''
  ratePays.value = ''
  rateCopay.value = ''
  addingRate.value = false
  saveState.value = 'saved'
  await load()
}

async function removeRate(r: Rate) {
  const { error } = await supabase.from('third_party_rates').delete().eq('id', r.id)
  if (error) return showToast(error.message, 'error')
  saveState.value = 'saved'
  await load()
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && draft.value && !retireOpen.value) closePanel()
}
onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

const input = 'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const fieldRow = 'flex flex-col gap-1.5 border-t border-line-row py-3 text-[13px] text-ink-500'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'
const th = 'py-2 pr-3 text-left text-[13px] font-normal text-ink-500'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Third parties', 'Terceros')">
      <UiBtn variant="primary" data-cy="tp-new" @click="open(null)">{{ t('New third party', 'Nuevo tercero') }}</UiBtn>
    </UiPageHeader>
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-6" data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-col gap-1.5">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Third parties', 'Terceros') }}</h2>
            <p class="text-[13px] leading-snug text-ink-500">
              {{
                t(
                  'Insurers, mutuas, medico-legal cases and companies you bill on behalf of a patient. What they owe never counts as the patient\'s debt.',
                  'Aseguradoras, mutuas, casos médico-legales y empresas a las que facturas por un paciente. Lo que deben nunca cuenta como deuda del paciente.',
                )
              }}
            </p>
          </header>

          <template v-if="loading">
            <UiSkeleton v-for="i in 3" :key="i" class="h-12 w-full rounded-ctl" />
          </template>
          <p v-else-if="thirdParties.length === 0" class="border-y border-line-row py-6 text-center text-[14px] text-ink-500" data-cy="tp-empty">
            {{ t('No third parties yet.', 'Aún no hay terceros.') }}
          </p>
          <template v-else>
            <div class="flex gap-5 border-b border-line-row" v-glide role="tablist">
              <button
                v-for="k in (['active', 'retired'] as const)"
                :key="k"
                type="button"
                role="tab"
                :aria-selected="tab === k"
                :data-cy="`tp-tab-${k}`"
                class="-mb-px border-b-2 pb-2 text-[14px]"
                :class="tab === k ? 'border-ink-900 text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-900'"
                @click="tab = k"
              >
                {{ k === 'active' ? t(`Active · ${active.length}`, `Activos · ${active.length}`) : t(`Retired · ${retired.length}`, `Retirados · ${retired.length}`) }}
              </button>
            </div>
            <table class="w-full">
              <thead class="max-sm:hidden">
                <tr>
                  <th :class="th">{{ t('Name', 'Nombre') }}</th>
                  <th :class="th">{{ t('Type', 'Tipo') }}</th>
                  <th :class="th">{{ t('CIF / NIF', 'CIF / NIF') }}</th>
                  <th :class="th">{{ t('Rates', 'Tarifas') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="tp in shown"
                  :key="tp.id"
                  data-cy="tp-row"
                  tabindex="0"
                  class="cursor-pointer border-t border-line-row hover:bg-surface-subtle focus-visible:bg-surface-subtle focus-visible:outline-none"
                  :class="draft?.id === tp.id ? 'bg-surface-subtle' : ''"
                  @click="open(tp)"
                  @keydown.enter="open(tp)"
                >
                  <td class="py-3 pr-3 text-[14.5px]" :class="tp.active ? 'text-ink-900' : 'text-ink-500'" data-cy="tp-row-name">{{ tp.name }}</td>
                  <td class="py-3 pr-3 text-[13.5px] text-ink-500 max-sm:hidden">{{ thirdPartyKindLabel(tp.kind, t) }}</td>
                  <td class="py-3 pr-3 font-mono text-[13px] text-ink-500 max-sm:hidden">{{ tp.tax_id || '—' }}</td>
                  <td class="py-3 text-[13.5px] text-ink-500">{{ ratesLabel(tp.id) }}</td>
                </tr>
                <tr v-if="shown.length === 0">
                  <td colspan="4" class="border-t border-line-row py-4 text-[13.5px] text-ink-500">
                    {{ tab === 'active' ? t('None active.', 'Ninguno activo.') : t('None retired.', 'Ninguno retirado.') }}
                  </td>
                </tr>
              </tbody>
            </table>
          </template>
        </div>
      </div>
    </div>

    <!-- The side panel: one third party, saved as it changes -->
    <aside
      v-if="draft"
      role="dialog"
      aria-modal="false"
      :aria-label="draft.id ? draft.name : t('New third party', 'Nuevo tercero')"
      data-cy="tp-form"
      class="fixed inset-y-0 right-0 z-40 flex w-full max-w-[420px] flex-col border-l border-line bg-surface shadow-popover"
    >
      <div class="flex items-center gap-2 border-b border-line-row px-5 py-3.5">
        <h2 class="min-w-0 flex-1 truncate text-[16px] font-medium text-ink-900">{{ draft.id ? (current?.name ?? draft.name) : t('New third party', 'Nuevo tercero') }}</h2>
        <button type="button" :class="iconBtn" data-cy="tp-close" :aria-label="t('Close', 'Cerrar')" :title="t('Close', 'Cerrar')" @click="closePanel">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
      <div class="flex flex-1 flex-col overflow-y-auto px-5 pb-6">
        <label :class="[fieldRow, '!border-t-0']">
          {{ t('Name', 'Nombre') }}
          <input v-model="draft.name" data-cy="tp-name" :class="input" type="text" maxlength="120" @change="saveField('name')" @keydown.enter.prevent="draft.id ? saveField('name') : create()" />
        </label>
        <label :class="fieldRow">
          {{ t('Type', 'Tipo') }}
          <select v-model="draft.kind" data-cy="tp-kind" :class="input" @change="saveField('kind')">
            <option v-for="k in THIRD_PARTY_KINDS" :key="k" :value="k">{{ thirdPartyKindLabel(k, t) }}</option>
          </select>
        </label>
        <label :class="fieldRow">
          {{ t('CIF / NIF', 'CIF / NIF') }}
          <input v-model="draft.tax_id" data-cy="tp-tax-id" :class="input" type="text" @change="saveField('tax_id')" />
        </label>
        <label :class="fieldRow">
          {{ t('Email', 'Email') }}
          <input v-model="draft.email" :class="input" type="email" @change="saveField('email')" />
        </label>
        <label :class="fieldRow">
          {{ t('Phone', 'Teléfono') }}
          <input v-model="draft.phone" :class="input" type="tel" @change="saveField('phone')" />
        </label>
        <label :class="fieldRow">
          {{ t('Contact', 'Persona de contacto') }}
          <input v-model="draft.contact_name" :class="input" type="text" @change="saveField('contact_name')" />
        </label>
        <label :class="fieldRow">
          {{ t('Address', 'Dirección') }}
          <input v-model="draft.address" :class="input" type="text" @change="saveField('address')" />
        </label>
        <label :class="fieldRow">
          {{ t('Notes', 'Notas') }}
          <textarea v-model="draft.notes" rows="2" class="w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none" @change="saveField('notes')" />
        </label>
        <p v-if="formError" class="pt-1 text-[13px] text-danger-text" data-cy="tp-error">{{ formError }}</p>

        <div v-if="!draft.id" class="flex items-center gap-2 pt-4">
          <UiBtn type="button" variant="primary" data-cy="tp-save" :disabled="creating" @click="create">{{ creating ? t('Creating…', 'Creando…') : t('Create', 'Crear') }}</UiBtn>
          <UiBtn type="button" @click="closePanel">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        </div>

        <template v-if="current">
          <section class="mt-6 flex flex-col" aria-labelledby="tp-rates-h">
            <h3 id="tp-rates-h" class="text-[15px] font-medium text-ink-900">{{ t('Rates by appointment type', 'Tarifas por tipo de cita') }}</h3>
            <p class="pb-2 text-[13px] text-ink-500">{{ t('What the third party pays and what the patient adds (copago).', 'Lo que paga el tercero y lo que pone el paciente (copago).') }}</p>
            <div v-if="ratesFor(current.id).length" class="grid grid-cols-[minmax(0,1fr)_80px_80px_34px] items-center gap-x-2 pb-1 text-[12.5px] text-ink-500">
              <span /><span class="text-right">{{ t('Pays', 'Paga') }}</span><span class="text-right">{{ t('Copago', 'Copago') }}</span><span />
            </div>
            <div v-for="r in ratesFor(current.id)" :key="r.id" class="grid grid-cols-[minmax(0,1fr)_80px_80px_34px] items-center gap-x-2 border-t border-line-row py-1.5 text-[13.5px]" data-cy="tp-rate">
              <span class="truncate text-ink-900">{{ typeName(r.appointment_type_id) }}</span>
              <span class="text-right tabular-nums text-ink-900">{{ formatMoney(r.pays_cents) }}</span>
              <span class="text-right tabular-nums text-ink-500">{{ formatMoney(r.copay_cents) }}</span>
              <button type="button" :class="iconBtn" :aria-label="t('Remove rate', 'Quitar tarifa')" :title="t('Remove rate', 'Quitar tarifa')" @click="removeRate(r)">
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
              </button>
            </div>
            <form v-if="addingRate" class="flex flex-wrap items-center gap-2 border-t border-line-row py-2" @submit.prevent="addRate(current)">
              <select v-model="rateTypeId" data-cy="tp-rate-type" :aria-label="t('Appointment type', 'Tipo de cita')" class="h-9 min-w-0 flex-1 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700">
                <option value="" disabled>{{ t('Appointment type', 'Tipo de cita') }}</option>
                <option v-for="ty in types" :key="ty.id" :value="ty.id">{{ ty.name }}</option>
              </select>
              <input v-model="ratePays" data-cy="tp-rate-pays" type="text" inputmode="decimal" :placeholder="withCurrencySymbol(t('Pays €', 'Paga €'))" :aria-label="withCurrencySymbol(t('Third party pays (€)', 'Paga el tercero (€)'))" class="h-9 w-20 rounded-ctl border border-line-control bg-surface px-2 text-right text-[13px]" />
              <input v-model="rateCopay" type="text" inputmode="decimal" :placeholder="withCurrencySymbol(t('Copago €', 'Copago €'))" :aria-label="withCurrencySymbol(t('Patient pays (€)', 'Paga el paciente (€)'))" class="h-9 w-20 rounded-ctl border border-line-control bg-surface px-2 text-right text-[13px]" />
              <UiBtn type="submit" data-cy="tp-rate-add" :disabled="!rateTypeId || !ratePays">{{ t('Add', 'Añadir') }}</UiBtn>
            </form>
            <button v-else type="button" class="flex min-h-[44px] items-center gap-2 border-t border-line-row text-left text-[14px] text-ink-500 hover:text-ink-900" data-cy="tp-rate-open" @click="addingRate = true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              {{ t('Add rate', 'Añadir tarifa') }}
            </button>
          </section>

          <div class="mt-8 flex flex-wrap items-center gap-2 border-t border-line-row pt-4">
            <template v-if="current.active">
              <UiBtn type="button" data-cy="tp-retire" @click="retireOpen = true">{{ t('Retire', 'Retirar') }}</UiBtn>
            </template>
            <template v-else>
              <UiBtn type="button" data-cy="tp-use-again" @click="setActive(current, true)">{{ t('Use again', 'Volver a usar') }}</UiBtn>
              <UiBtn type="button" class="!text-danger-text" data-cy="tp-delete" @click="remove(current)">{{ t('Delete', 'Eliminar') }}</UiBtn>
            </template>
          </div>
        </template>
      </div>
    </aside>

    <UiConfirmDialog
      v-if="retireOpen && current"
      :title="t(`Retire ${current.name}?`, `¿Retirar ${current.name}?`)"
      :confirm-label="t('Retire', 'Retirar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="setActive(current, false)"
      @cancel="retireOpen = false"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{ t('It is no longer offered for new visits. Patients covered by it and what it already owes stay as they are.', 'Deja de ofrecerse para visitas nuevas. Los pacientes que cubre y lo que ya debe se quedan como están.') }}
      </p>
    </UiConfirmDialog>

    <SettingsSaveState :state="saveState" />
  </div>
</template>
