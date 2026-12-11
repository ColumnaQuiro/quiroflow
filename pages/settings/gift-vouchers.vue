<script setup lang="ts">
import { formatEur } from '~/utils/billing'
import { parseEurosToCents } from '~/utils/appointmentTypes'

// Bonos regalo: what the clinic sells as a gift on its public page
// (/regalo/<slug>) -- amounts, services, bonos -- and for how long they last;
// then every voucher sold, where it is, and "Reenviar". Redeeming is done
// from the patient's Money tab, or by the patient when they book.
// Settings under billing_config; the list is read under billing_access
// (gift_vouchers' RLS), as the money is.
//
// «Lujo y simplicidad» (Ajustes 5 · Lo que vendes, 11 Dec 2026): two tabs,
// Ajustes and Vendidos. Ajustes opens with the same status box as Reserva
// online (closed + Habilitar, open + Cerrar) and the page's link above it,
// and saves each change as it is made.
interface Settings { enabled: boolean; amounts_cents: number[]; allow_custom_amount: boolean; package_ids: string[]; appointment_type_ids: string[]; valid_months: number }
interface Voucher { id: string; code: string; kind: string; item_name: string; value_cents: number; to_name: string; from_name: string; deliver_to: string; recipient_email: string | null; send_on: string | null; status: string; paid_at: string | null; sent_at: string | null; expires_at: string | null; redeemed_at: string | null }

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()
const authedFetch = useAuthedFetch()
const { can } = usePermission()

const DEFAULTS: Settings = { enabled: false, amounts_cents: [3000, 5000, 10000], allow_custom_amount: true, package_ids: [], appointment_type_ids: [], valid_months: 12 }
const settings = ref<Settings>({ ...DEFAULTS })
const packages = ref<{ id: string; name: string; price_cents: number }[]>([])
const types = ref<{ id: string; name: string; default_price_cents: number }[]>([])
const vouchers = ref<Voucher[]>([])
const slug = ref('')
const stripeReady = ref(true)
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
const newAmount = ref('')
const resendingId = ref<string | null>(null)
const tab = ref<'settings' | 'sold'>('settings')

async function load() {
  const [{ data: s }, { data: p }, { data: at }, { data: v }, { data: acc }] = await Promise.all([
    supabase.from('gift_voucher_settings').select('*').maybeSingle(),
    supabase.from('packages').select('id, name, price_cents').order('name'),
    supabase.from('appointment_types').select('id, name, default_price_cents').is('archived_at', null).order('sort_order'),
    can('billing_access') ? supabase.from('gift_vouchers').select('*').neq('status', 'pending').order('created_at', { ascending: false }).limit(200) : Promise.resolve({ data: [] }),
    supabase.from('accounts').select('slug, stripe_publishable_key').eq('id', store.accountId!).maybeSingle(),
  ])
  if (s) settings.value = { ...DEFAULTS, ...(s as unknown as Settings) }
  packages.value = (p as typeof packages.value | null) ?? []
  types.value = (at as typeof types.value | null) ?? []
  vouchers.value = (v as Voucher[] | null) ?? []
  slug.value = (acc as { slug: string | null } | null)?.slug ?? ''
  stripeReady.value = !!(acc as { stripe_publishable_key: string | null } | null)?.stripe_publishable_key
  loading.value = false
}
onMounted(load)

// Every change is saved as it is made: one row per account, written whole.
async function save() {
  saveState.value = 'saving'
  const { error } = await supabase.from('gift_voucher_settings').upsert({ account_id: store.accountId!, ...settings.value, updated_at: new Date().toISOString() } as never, { onConflict: 'account_id' })
  if (error) {
    saveState.value = 'error'
    showToast(t("Couldn't save. Try again.", 'No se ha podido guardar. Inténtalo de nuevo.'), 'error')
    return
  }
  saveState.value = 'saved'
}
function setEnabled(on: boolean) {
  settings.value.enabled = on
  save()
}
function addAmount() {
  const cents = parseEurosToCents(newAmount.value)
  if (!cents || cents < 100 || settings.value.amounts_cents.includes(cents)) return
  settings.value.amounts_cents = [...settings.value.amounts_cents, cents].sort((a, b) => a - b)
  newAmount.value = ''
  save()
}
function removeAmount(c: number) {
  settings.value.amounts_cents = settings.value.amounts_cents.filter((x) => x !== c)
  save()
}
function setCustom(on: boolean) {
  settings.value.allow_custom_amount = on
  save()
}
function toggle(list: 'package_ids' | 'appointment_type_ids', id: string, on: boolean) {
  const cur = settings.value[list]
  settings.value[list] = on ? [...cur, id] : cur.filter((x) => x !== id)
  save()
}

// What can be given: the appointment types, then the bonos. Six in view, and
// «Ver los N» for the rest.
const giftables = computed(() => [
  ...types.value.map((ty) => ({ key: `type:${ty.id}`, id: ty.id, list: 'appointment_type_ids' as const, name: ty.name, cents: ty.default_price_cents, noPrice: ty.default_price_cents < 100 })),
  ...packages.value.map((p) => ({ key: `package:${p.id}`, id: p.id, list: 'package_ids' as const, name: p.name, cents: p.price_cents, noPrice: false })),
])
const showAll = ref(false)
const shownGiftables = computed(() => (showAll.value ? giftables.value : giftables.value.slice(0, 6)))

// --- open or closed --------------------------------------------------------------
const status = computed<'open' | 'closed' | 'no-stripe'>(() => {
  if (!stripeReady.value) return 'no-stripe'
  return settings.value.enabled ? 'open' : 'closed'
})
const statusDetail = computed(() => {
  if (status.value === 'no-stripe') return t('Connect Stripe to sell them online: they are paid by card.', 'Conecta Stripe para venderlos online: se pagan con tarjeta.')
  if (status.value === 'closed') return t('Nobody can buy a gift voucher on your page.', 'Nadie puede comprar un bono regalo en tu página.')
  return t('Anyone can buy a gift voucher on your page.', 'Cualquiera puede comprar un bono regalo en tu página.')
})

const mounted = ref(false)
onMounted(() => (mounted.value = true))
const pageUrl = computed(() => (slug.value && mounted.value ? `${window.location.origin}/regalo/${slug.value}` : ''))
const shownUrl = computed(() => pageUrl.value.replace(/^https?:\/\//, ''))
function copyLink() {
  navigator.clipboard?.writeText(pageUrl.value)
  showToast(t('Link copied', 'Enlace copiado'))
}

// --- sold ---------------------------------------------------------------------------
async function resend(v: Voucher) {
  resendingId.value = v.id
  try {
    await authedFetch('/api/gift-vouchers/resend', { method: 'POST', body: { id: v.id } })
    showToast(t('Sent again', 'Reenviado'))
    await load()
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? t("Couldn't send it.", 'No se ha podido enviar.'), 'error')
  } finally {
    resendingId.value = null
  }
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'short' }) : '')
const monthYear = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(t('en-GB', 'es-ES'), { month: 'short', year: 'numeric' }) : '')
const expired = (v: Voucher) => v.status === 'paid' && !!v.expires_at && Date.parse(v.expires_at) < Date.now()
function state(v: Voucher): { text: string; dot: string } {
  if (v.status === 'redeemed') return { text: t(`Redeemed ${day(v.redeemed_at)}`, `Canjeado el ${day(v.redeemed_at)}`), dot: 'bg-success-accent' }
  if (expired(v)) return { text: t('Expired', 'Caducado'), dot: 'bg-ink-faint3' }
  if (!v.sent_at) return { text: v.send_on ? t(`Goes out ${day(v.send_on)}`, `Se envía el ${day(v.send_on)}`) : t('Not sent yet', 'No enviado todavía'), dot: 'bg-ink-faint3' }
  return { text: v.expires_at ? t(`Not redeemed · expires ${monthYear(v.expires_at)}`, `Sin canjear · caduca ${monthYear(v.expires_at)}`) : t('Not redeemed', 'Sin canjear'), dot: 'bg-warning-accent' }
}
const thisYear = computed(() => vouchers.value.filter((v) => v.paid_at && v.paid_at.slice(0, 4) === String(new Date().getFullYear())))
const thisYearCents = computed(() => thisYear.value.reduce((a, v) => a + v.value_cents, 0))
const outstandingCents = computed(() => vouchers.value.filter((v) => v.status === 'paid' && !expired(v)).reduce((a, v) => a + v.value_cents, 0))

const input = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2 text-[14.5px]'
const h2 = 'flex items-center gap-1 text-[16px] font-medium text-ink-900'
const iconBtn = 'inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11'
const ghostBtn = 'inline-flex h-[34px] items-center rounded-ctl px-2.5 text-[14px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11'
const th = 'pb-2.5 pr-3 text-left text-[13px] font-normal text-ink-500'
const td = 'border-t border-line-row py-3 pr-3 text-[14px] text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Gift vouchers', 'Bonos regalo')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[880px] flex-1 flex-col gap-6" data-cy="gift-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div class="mr-auto flex items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Gift vouchers', 'Bonos regalo') }}</h2>
              <SettingsHelpIcon
                :text="t(
                  'Sold on your public gift page, paid by card through your Stripe and emailed with a code. Redeemed when the person books online, or from their Money tab.',
                  'Se venden en tu página pública de regalos, se pagan con tarjeta a través de tu Stripe y se envían por correo con un código. Se canjean al reservar online o desde la pestaña Dinero del paciente.',
                )"
              />
            </div>
            <span v-if="pageUrl" class="flex min-w-0 items-center gap-0.5">
              <span class="mr-1 min-w-0 truncate font-mono text-[12.5px] text-ink-500" data-cy="gift-page-link">{{ shownUrl }}</span>
              <button type="button" :class="iconBtn" :aria-label="t('Copy the link', 'Copiar el enlace')" :title="t('Copy the link', 'Copiar el enlace')" data-cy="gift-copy-link" @click="copyLink">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" /></svg>
              </button>
              <a :href="pageUrl" target="_blank" rel="noopener" :class="iconBtn" :aria-label="t('Open the gift page', 'Abrir la página de regalos')" :title="t('Open the gift page', 'Abrir la página de regalos')" data-cy="gift-open-page">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h4v4M13 3L7.5 8.5M11 9.5V13H3V5h3.5" /></svg>
              </a>
            </span>
          </header>

          <nav v-if="can('billing_access')" :aria-label="t('Parts of gift vouchers', 'Partes de los bonos regalo')" class="-mt-1 flex gap-7 border-b border-line">
            <button
              v-for="x in [{ id: 'settings' as const, label: t('Settings', 'Ajustes') }, { id: 'sold' as const, label: t(`Sold · ${vouchers.length}`, `Vendidos · ${vouchers.length}`) }]"
              :key="x.id"
              type="button"
              :data-cy="`gift-tab-${x.id}`"
              :aria-current="tab === x.id ? 'page' : undefined"
              class="relative -mb-px shrink-0 pb-3 text-[14.5px]"
              :class="tab === x.id ? 'border-b-2 border-ink-900 font-medium text-ink-900' : 'text-ink-500 hover:text-ink-900'"
              @click="tab = x.id"
            >
              {{ x.label }}
            </button>
          </nav>

          <UiSkeleton v-if="loading" class="h-40 w-full rounded-card" />

          <!-- Ajustes -->
          <template v-else-if="tab === 'settings'">
            <!-- Whether anybody can buy one, and the one button that changes it. -->
            <div role="status" class="flex flex-wrap items-center gap-3 rounded-card border border-line py-3 pl-4 pr-3" data-cy="gift-status" :data-status="status">
              <span aria-hidden="true" class="h-2 w-2 shrink-0 rounded-full" :class="status === 'open' ? 'bg-success-text shadow-[0_0_0_4px_rgb(var(--color-success-bg))]' : 'bg-danger-text shadow-[0_0_0_4px_rgb(var(--color-danger-bg))]'" />
              <div class="flex min-w-[200px] flex-1 flex-col">
                <span class="text-[14.5px] font-medium text-ink-900">{{ status === 'open' ? t('Online sales open', 'Venta online abierta') : t('Online sales closed', 'Venta online cerrada') }}</span>
                <span class="text-[13px] text-ink-500">{{ statusDetail }}</span>
              </div>
              <NuxtLink v-if="status === 'no-stripe'" to="/settings/integrations" class="inline-flex h-8 items-center rounded-ctl bg-ink-900 px-3.5 text-[13.5px] font-medium text-surface hover:bg-ink-700 touch:h-11" data-cy="gift-connect-stripe">
                {{ t('Connect Stripe', 'Conectar Stripe') }}
              </NuxtLink>
              <button v-else-if="status === 'closed'" type="button" class="inline-flex h-8 items-center rounded-ctl bg-ink-900 px-3.5 text-[13.5px] font-medium text-surface hover:bg-ink-700 touch:h-11" data-cy="gift-open" @click="setEnabled(true)">
                {{ t('Enable', 'Habilitar') }}
              </button>
              <button v-else type="button" class="inline-flex h-8 items-center rounded-ctl px-3 text-[13.5px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11" data-cy="gift-close" @click="setEnabled(false)">
                {{ t('Close', 'Cerrar') }}
              </button>
            </div>

            <section aria-labelledby="h-amounts">
              <h3 id="h-amounts" :class="[h2, 'pb-2']">
                {{ t('Amounts', 'Importes') }}
                <SettingsHelpIcon :text="t('Become credit on the patient’s account when redeemed.', 'Se convierten en saldo a favor del paciente al canjearlos.')" />
              </h3>
              <div :class="row">
                <span class="w-[150px] shrink-0 text-ink-900">{{ t('Fixed amounts', 'Importes fijos') }}</span>
                <div class="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span v-for="c in settings.amounts_cents" :key="c" class="inline-flex items-center tabular-nums text-ink-900" data-cy="gift-amount">
                    {{ formatEur(c) }}
                    <button type="button" class="ml-0.5 flex h-7 w-7 items-center justify-center rounded-ctl text-ink-faint3 hover:bg-surface-subtle hover:text-ink-900 touch:h-10 touch:w-10" :aria-label="t(`Remove ${formatEur(c)}`, `Quitar ${formatEur(c)}`)" :title="t('Remove', 'Quitar')" @click="removeAmount(c)">
                      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                    </button>
                  </span>
                  <form class="flex items-center gap-1" @submit.prevent="addAmount">
                    <input v-model="newAmount" :class="[input, 'w-28']" inputmode="decimal" :placeholder="t('e.g. 75', 'p. ej. 75')" :aria-label="t('Add an amount', 'Añadir importe')" data-cy="gift-new-amount" />
                    <button type="submit" :class="ghostBtn" data-cy="gift-add-amount">{{ t('Add', 'Añadir') }}</button>
                  </form>
                </div>
              </div>
              <div :class="row">
                <span id="gift-custom-label" class="w-[150px] shrink-0 text-ink-900">{{ t('Another amount', 'Otro importe') }}</span>
                <span class="flex items-center gap-3">
                  <SettingsToggle tone="ink" :model-value="settings.allow_custom_amount" aria-labelledby="gift-custom-label" data-cy="gift-custom" @update:model-value="setCustom" />
                  <span class="text-[13px] text-ink-500">{{ t('From 20 to 300 €', 'De 20 a 300 €') }}</span>
                </span>
              </div>
              <div class="border-t border-line-row" />
            </section>

            <section aria-labelledby="h-items">
              <div class="flex items-center gap-3 pb-2">
                <h3 id="h-items" :class="[h2, 'flex-1']">
                  {{ t('Services and bonos', 'Servicios y bonos') }}
                  <SettingsHelpIcon :text="t('A service becomes credit for its price; a bono becomes that bono.', 'Un servicio se convierte en saldo por su precio; un bono, en ese bono.')" />
                </h3>
                <button v-if="giftables.length > 6" type="button" class="text-[13px] text-ink-500 hover:text-ink-900" data-cy="gift-items-all" @click="showAll = !showAll">
                  {{ showAll ? t('Show fewer', 'Ver menos') : t(`See all ${giftables.length}`, `Ver los ${giftables.length}`) }}
                </button>
              </div>
              <p v-if="!giftables.length" :class="[row, 'text-[13.5px] text-ink-500']">{{ t('No appointment types or bonos yet.', 'Todavía no hay tipos de cita ni bonos.') }}</p>
              <div v-for="g in shownGiftables" :key="g.key" :class="row" data-cy="gift-item" :data-name="g.name">
                <span :id="`gift-${g.key}`" class="min-w-0 flex-1 text-ink-900">
                  {{ g.name }} <span class="text-[13px] text-ink-500">· {{ g.noPrice ? t('no price', 'sin precio') : formatEur(g.cents) }}</span>
                </span>
                <SettingsToggle
                  tone="ink"
                  :model-value="settings[g.list].includes(g.id)"
                  :disabled="g.noPrice"
                  :aria-labelledby="`gift-${g.key}`"
                  data-cy="gift-item-toggle"
                  @update:model-value="(on: boolean) => toggle(g.list, g.id, on)"
                />
              </div>
              <div class="border-t border-line-row" />
            </section>

            <section aria-labelledby="h-valid">
              <h3 id="h-valid" :class="[h2, 'pb-2']">{{ t('Validity', 'Validez') }}</h3>
              <div :class="row">
                <label for="gift-valid" class="flex w-[150px] shrink-0 items-center gap-1 text-ink-900">
                  {{ t('Expires after', 'Caduca a los') }}
                  <SettingsHelpIcon :text="t('The factura is issued when it is redeemed, as an amount on account or as the bono. Check it with your accountant.', 'La factura se emite al canjearlo, como saldo a cuenta o como el bono. Confírmalo con tu gestoría.')" />
                </label>
                <select id="gift-valid" v-model.number="settings.valid_months" :class="[input, 'w-[150px]']" data-cy="gift-valid" @change="save">
                  <option v-for="m in [6, 12, 18, 24]" :key="m" :value="m">{{ t(`${m} months`, `${m} meses`) }}</option>
                </select>
              </div>
              <div class="border-t border-line-row" />
            </section>
          </template>

          <!-- Vendidos -->
          <template v-else>
            <p class="text-[14.5px] text-ink-900" data-cy="gift-sold-summary">
              {{ t(`${thisYear.length} this year`, `${thisYear.length} este año`) }} <span class="text-ink-500">·</span> {{ formatEur(thisYearCents) }} <span class="text-ink-500">·</span>
              {{ t(`${formatEur(outstandingCents)} not yet redeemed`, `${formatEur(outstandingCents)} sin canjear`) }}
            </p>
            <p v-if="!vouchers.length" class="border-y border-line-row py-4 text-[13.5px] text-ink-500" data-cy="gift-none-sold">{{ t('None sold yet.', 'Aún no se ha vendido ninguno.') }}</p>
            <div v-else class="overflow-x-auto">
              <table class="w-full min-w-[720px]">
                <thead>
                  <tr>
                    <th :class="th">{{ t('Code', 'Código') }}</th>
                    <th :class="th">{{ t('Gift', 'Regalo') }}</th>
                    <th :class="th">{{ t('For', 'Para') }}</th>
                    <th :class="th">{{ t('From', 'De') }}</th>
                    <th :class="th">{{ t('Status', 'Estado') }}</th>
                    <th :class="th" />
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="v in vouchers" :key="v.id" data-cy="gift-row">
                    <td :class="td" class="font-mono text-[13px] text-ink-500">{{ v.code }}</td>
                    <td :class="td">{{ v.kind === 'amount' ? formatEur(v.value_cents) : v.item_name }}</td>
                    <td :class="td">{{ v.to_name }}</td>
                    <td :class="td">{{ v.from_name }}</td>
                    <td :class="td">
                      <span class="inline-flex items-center gap-[7px] text-[13.5px] text-ink-700"><span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="state(v).dot" aria-hidden="true" />{{ state(v).text }}</span>
                    </td>
                    <td :class="td" class="w-[44px] !pr-0 text-right">
                      <!-- The one thing to do with a voucher here: send it (again). -->
                      <button
                        v-if="v.status === 'paid' && !expired(v)"
                        type="button"
                        :class="iconBtn"
                        :disabled="resendingId === v.id"
                        :aria-label="v.sent_at ? t(`Resend ${v.code}`, `Reenviar ${v.code}`) : t(`Send ${v.code} now`, `Enviar ${v.code} ya`)"
                        :title="v.sent_at ? t('Resend', 'Reenviar') : t('Send now', 'Enviar ya')"
                        data-cy="gift-resend"
                        @click="resend(v)"
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 3L10 14M21 3l-7 18-4-7-7-4 18-7z" /></svg>
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>
        </div>
      </div>
    </div>

    <SettingsSaveState :state="saveState" />
  </div>
</template>
