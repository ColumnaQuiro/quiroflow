<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { parseEurosToCents } from '~/utils/appointmentTypes'
import { exemptionClause } from '~/utils/facturaTax'

// What a clinic charges for beyond appointment types: offered on quick
// receipts and when billing an appointment.
//
// There is no per-service tax field any more. services_products.tax_rate was
// saved and never read -- a factura's IVA comes from one account-wide rule
// (utils/facturaTax), so typing 21% here changed nothing on any document.
// The page says what that rule is instead, in one line that links to where
// it is changed. The column stays, at its default.
//
// «Lujo y simplicidad» (Ajustes 5 · Lo que vendes, 11 Dec 2026): a plain list
// like Salas, edited in the row itself with ✓ and ✕ (Enter and Esc). A new
// service is added in a row of its own the same way.

interface ServiceRow {
  id: string
  name: string
  price_cents: number
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const services = ref<ServiceRow[]>([])
const uses = ref<Record<string, number>>({})
const loading = ref(true)
const { taxType, taxName } = useFacturaTaxType(() => store.accountId)
const taxRule = ref<{ factura_tax_rate_bp: number; factura_tax_exemption_code: string | null } | null>(null)

async function load() {
  const [{ data }, { data: account }] = await Promise.all([
    supabase.from('services_products').select('id, name, price_cents').eq('kind', 'service').order('name'),
    supabase.from('accounts').select('factura_tax_rate_bp, factura_tax_exemption_code').eq('id', store.accountId!).maybeSingle(),
  ])
  services.value = data ?? []
  taxRule.value = account ?? null
  loading.value = false
  // How often each has been charged, which decides whether Delete is offered:
  // a charged service is refused by the database anyway
  // (invoice_line_items.service_id is `on delete restrict`), since deleting it
  // would take its receipts out of the income report's by-service figures. A
  // head count each, since a select of every line item would hit the row cap.
  const counts = await Promise.all(services.value.map((s) => supabase.from('invoice_line_items').select('id', { count: 'exact', head: true }).eq('service_id', s.id)))
  uses.value = Object.fromEntries(services.value.map((s, i) => [s.id, counts[i].count ?? 0]))
}
onMounted(load)

// The IVA rule in one line; the link to Facturación follows it.
const taxLine = computed(() => {
  const rule = taxRule.value
  if (!rule) return ''
  const clause = exemptionClause(rule.factura_tax_exemption_code, taxType.value)
  const rate = (rule.factura_tax_rate_bp / 100).toLocaleString('es-ES')
  if (taxName.value === 'IGIC') {
    return clause ? t(`No IGIC: ${clause}. Changed in`, `Sin IGIC: ${clause}. Se cambia en`) : t(`IGIC at ${rate}% included in the price. Changed in`, `IGIC del ${rate} % incluido en el precio. Se cambia en`)
  }
  if (clause) return t(`No IVA: ${clause}. Changed in`, `Sin IVA: ${clause}. Se cambia en`)
  return t(`IVA at ${rate}% included in the price. Changed in`, `IVA del ${rate} % incluido en el precio. Se cambia en`)
})

function usesLabel(id: string) {
  const n = uses.value[id]
  if (n === undefined) return ''
  if (n === 0) return t('Not charged yet', 'Aún sin cobrar')
  return n === 1 ? t('Charged once', 'Cobrado 1 vez') : t(`Charged ${n} times`, `Cobrado ${n} veces`)
}

function centsToInput(cents: number) {
  return (cents / 100).toFixed(2).replace('.', ',')
}

// --- adding, in a row of its own ---

const addingNew = ref(false)
const newName = ref('')
const newPrice = ref('')
const adding = ref(false)
const addError = ref('')

function startAdd() {
  editingId.value = null
  addingNew.value = true
  newName.value = ''
  newPrice.value = ''
  addError.value = ''
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="service-new-name"]')?.focus())
}

async function addService() {
  addError.value = ''
  const name = newName.value.trim()
  const cents = parseEurosToCents(newPrice.value)
  if (!name || cents === null || !Number.isFinite(cents) || cents < 0) {
    addError.value = t('A service needs a name and a price.', 'Un servicio necesita nombre y precio.')
    return
  }
  adding.value = true
  const { error } = await supabase.from('services_products').insert({ account_id: store.accountId!, name, price_cents: cents })
  adding.value = false
  if (error) {
    addError.value = error.message
    return
  }
  addingNew.value = false
  await load()
}

// --- editing in place ---

const editingId = ref<string | null>(null)
const editName = ref('')
const editPrice = ref('')
const editError = ref('')

function startEdit(s: ServiceRow) {
  addingNew.value = false
  editingId.value = s.id
  editName.value = s.name
  editPrice.value = centsToInput(s.price_cents)
  editError.value = ''
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="service-edit-name"]')?.focus())
}

async function saveEdit(s: ServiceRow) {
  const name = editName.value.trim()
  const cents = parseEurosToCents(editPrice.value)
  if (!name || cents === null || !Number.isFinite(cents) || cents < 0) {
    editError.value = t('A service needs a name and a price.', 'Un servicio necesita nombre y precio.')
    return
  }
  if (name === s.name && cents === s.price_cents) {
    editingId.value = null
    return
  }
  const { error } = await supabase.from('services_products').update({ name, price_cents: cents }).eq('id', s.id)
  if (error) {
    editError.value = error.message
    return
  }
  s.name = name
  s.price_cents = cents
  editingId.value = null
}

async function removeService(s: ServiceRow) {
  const { error } = await supabase.from('services_products').delete().eq('id', s.id)
  if (error) {
    // The count above only sees receipts this user can open; the database
    // sees them all, and refuses a service charged on any of them
    // (invoice_line_items.service_id is `on delete restrict`).
    showToast(
      error.code === '23503'
        ? t(`${s.name} has been charged on receipts, so it cannot be deleted. Rename it instead.`, `${s.name} ya se ha cobrado en recibos, así que no se puede eliminar. Cámbiale el nombre.`)
        : error.message,
      'error',
    )
    await load()
    return
  }
  await load()
}

const grid = 'grid grid-cols-[minmax(0,1fr)_96px_76px] items-center gap-x-3 sm:grid-cols-[minmax(0,1fr)_120px_160px_76px] sm:gap-x-4'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Services', 'Servicios')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col" data-cy="services-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Services', 'Servicios') }}</h2>
              <UiHelpIcon
                :text="t(
                  'What you charge for beyond appointment types: offered on quick receipts and when charging an appointment. A new price applies from now on; a service already charged can be renamed, not deleted.',
                  'Lo que cobras además de los tipos de cita: se ofrece en los recibos rápidos y al cobrar una cita. Un precio nuevo vale desde ahora; un servicio ya cobrado se puede renombrar, no eliminar.',
                )"
              />
            </div>
            <UiBtn variant="primary" data-cy="service-add" @click="startAdd">{{ t('New service', 'Nuevo servicio') }}</UiBtn>
          </header>

          <section :aria-label="t('Services', 'Servicios')" class="mt-6">
            <div :class="grid" class="pb-2.5 text-[13px] text-ink-500 max-sm:hidden">
              <span>{{ t('Name', 'Nombre') }}</span>
              <span class="text-right">{{ t('Price', 'Precio') }}</span>
              <span />
              <span />
            </div>

            <template v-if="loading">
              <div v-for="i in 4" :key="i" class="flex min-h-[56px] items-center gap-4 border-t border-line-row" aria-hidden="true">
                <UiSkeleton class="h-4 w-48 rounded-ctlSm" />
                <UiSkeleton class="ml-auto h-4 w-16 rounded-ctlSm" />
              </div>
            </template>

            <!-- A new one, in a row of its own at the top. -->
            <form v-if="addingNew" :class="grid" class="min-h-[60px] border-t border-line-row py-2" data-cy="service-new" @submit.prevent="addService">
              <UiInput
                v-model="newName"
                data-cy="service-new-name"
                type="text"
                :placeholder="t('E.g. Clinical report', 'Ej. Informe clínico')"
                :aria-label="t('New service name', 'Nombre del nuevo servicio')"
                class="w-full min-w-0"
                @keydown.esc="addingNew = false"
              />
              <UiInput v-model="newPrice" data-cy="service-new-price" type="text" inputmode="decimal" placeholder="40,00" :aria-label="withCurrencySymbol(t('Price (€)', 'Precio (€)'))" class="w-full min-w-0 text-right" @keydown.esc="addingNew = false" />
              <span class="max-sm:hidden" />
              <span class="flex justify-end">
                <UiIconBtn type="submit" icon="check" size="md" :label="t('Add service', 'Añadir servicio')" data-cy="service-new-save" :disabled="adding || !newName.trim()" />
                <UiIconBtn icon="close" size="md" :label="t('Cancel', 'Cancelar')" data-cy="service-new-cancel" @click="addingNew = false" />
              </span>
              <p v-if="addError" class="col-span-full pt-1 text-[12.5px] text-danger-text">{{ addError }}</p>
            </form>

            <p v-if="!loading && services.length === 0 && !addingNew" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted" data-cy="services-empty">
              {{ t('No services yet.', 'Todavía no hay servicios.') }}
            </p>

            <template v-for="s in loading ? [] : services" :key="s.id">
              <form v-if="editingId === s.id" :class="grid" class="min-h-[60px] border-t border-line-row py-2" @submit.prevent="saveEdit(s)">
                <UiInput v-model="editName" data-cy="service-edit-name" type="text" :aria-label="t('Name', 'Nombre')" class="w-full min-w-0" @keydown.esc="editingId = null" />
                <UiInput v-model="editPrice" data-cy="service-edit-price" type="text" inputmode="decimal" :aria-label="withCurrencySymbol(t('Price (€)', 'Precio (€)'))" class="w-full min-w-0 text-right" @keydown.esc="editingId = null" />
                <span class="text-right text-[13.5px] text-ink-500 max-sm:hidden">{{ usesLabel(s.id) }}</span>
                <span class="flex justify-end">
                  <UiIconBtn type="submit" icon="check" size="md" :label="t('Save', 'Guardar')" data-cy="service-edit-save" />
                  <UiIconBtn icon="close" size="md" :label="t('Cancel', 'Cancelar')" data-cy="service-edit-cancel" @click="editingId = null" />
                </span>
                <p v-if="editError" class="col-span-full pt-1 text-[12.5px] text-danger-text">{{ editError }}</p>
              </form>
              <div v-else data-cy="service-row" :class="grid" class="min-h-[56px] border-t border-line-row py-1.5">
                <span class="flex min-w-0 flex-col">
                  <span class="truncate text-[14.5px] text-ink-900" data-cy="service-name">{{ s.name }}</span>
                  <span class="text-[12.5px] text-ink-500 sm:hidden">{{ usesLabel(s.id) }}</span>
                </span>
                <span class="text-right tabular-nums text-[14.5px] text-ink-900" data-cy="service-price">{{ formatMoney(s.price_cents) }}</span>
                <span class="text-right text-[13.5px] text-ink-500 max-sm:hidden" data-cy="service-uses">{{ usesLabel(s.id) }}</span>
                <span class="flex justify-end">
                  <UiIconBtn icon="pencil" size="md" :label="t(`Edit ${s.name}`, `Editar ${s.name}`)" data-cy="service-edit" :title="t('Edit', 'Editar')" @click="startEdit(s)" />
                  <UiIconBtn v-if="uses[s.id] === 0" icon="trash" size="md" tone="danger" :label="t(`Delete ${s.name}`, `Eliminar ${s.name}`)" data-cy="service-delete" :title="t('Delete', 'Eliminar')" @click="removeService(s)" />
                  <span v-else class="w-[34px] shrink-0 touch:w-11" aria-hidden="true" />
                </span>
              </div>
            </template>
            <div class="border-t border-line-row" />

            <p v-if="taxLine" class="pt-3.5 text-[13px] leading-snug text-ink-500" data-cy="services-tax-line">
              {{ taxLine }}
              <NuxtLink to="/settings/invoicing#tax" class="text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-500">{{ t('Invoicing', 'Facturación') }}</NuxtLink>.
            </p>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>
