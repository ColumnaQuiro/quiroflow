<script setup lang="ts">
import type { Tables } from '~/types/database.types'

// Settings > Pagos: how money comes in. The methods a payment is recorded
// with, and the two services that charge on a schedule by themselves.
//
// «Lujo y simplicidad» (canvas 2, 11 Dec 2026): hairline rows, saved as they
// change. Stripe and GoCardless are only their status here, with a link to
// Integraciones, where their connection is made and managed (test, own keys,
// disconnect). Both still land here on the way back from connecting, so the
// "connected" and error notes stay on this page.

const supabase = useSupabaseClient()
const store = useAccountStore()
const route = useRoute()
useScrollToHash()
const t = useT()
const { showToast } = useToast()

const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

// --- Stripe and GoCardless, as their status -----------------------------------
const loading = ref(true)
const stripeAccountId = ref<string | null>(null)
const stripeOnKeys = ref(false)
const stripeLive = ref<boolean | null>(null)
// Patients paying their visits from the app (server/utils/appPayments.ts).
const appPayments = ref(false)
const savingAppPayments = ref(false)

interface GoCardlessStatus {
  configured: boolean
  connected: boolean
  organisationId?: string | null
  organisationName?: string | null
  verifyUrl?: string | null
  environment?: 'live' | 'sandbox' | null
  verificationStatus?: string | null
  revokedElsewhere?: boolean
}
const gocardless = ref<GoCardlessStatus | null>(null)
const gocardlessFailed = ref(false)

// «Suscripciones que ya tenías en Stripe» (canvas «Ajustes 10», point 12,
// 18 Dec 2026): pairing the subscriptions a clinic already charged in Stripe
// with their patient and membership. It was a «source» in Settings › Import,
// but it brings no patients across, and Stripe is connected here. The same
// component, in a side panel; ?open=stripe-subscriptions opens it (the old
// Import address redirects there).
const pairingStripe = ref(route.query.open === 'stripe-subscriptions')

// From the OAuth redirects' query strings, then stripped so a refresh does not
// keep showing a stale result.
const stripeError = ref(typeof route.query.stripe_error === 'string' ? route.query.stripe_error : '')
const stripeJustConnected = ref(route.query.stripe_connected === '1')
// "Connect" opens Stripe in a new tab, so its callback lands in THAT tab.
const returnedFromStripe = route.query.stripe_connected === '1'
const gocardlessError = ref(typeof route.query.gocardless_error === 'string' ? route.query.gocardless_error : '')
const gocardlessJustConnected = ref(route.query.gocardless === 'connected')
onMounted(() => {
  if (route.query.stripe_error || route.query.stripe_connected || route.query.gocardless_error || route.query.gocardless) {
    const { stripe_error: _a, stripe_connected: _b, gocardless: _c, gocardless_error: _d, ...rest } = route.query
    navigateTo({ path: route.path, query: rest, hash: route.hash }, { replace: true })
  }
})

async function loadConnections() {
  const [{ data }, secrets, gc] = await Promise.all([
    supabase.from('accounts').select('stripe_connect_account_id, stripe_app_payments_enabled').eq('id', store.accountId!).maybeSingle(),
    useStaffFetch<{ stripeSecretKey: boolean }>('/api/stripe/secrets').catch(() => ({ stripeSecretKey: false })),
    // refresh=1 re-reads the verification status from GoCardless, which is
    // also what its return from its verification pages relies on.
    useStaffFetch<GoCardlessStatus>('/api/gocardless/status', { query: { refresh: '1' } }).catch(() => null),
  ])
  stripeAccountId.value = data?.stripe_connect_account_id ?? null
  appPayments.value = data?.stripe_app_payments_enabled ?? false
  stripeOnKeys.value = !stripeAccountId.value && secrets.stripeSecretKey
  gocardless.value = gc
  gocardlessFailed.value = gc === null
  loading.value = false
  // Live or test, said beside the account: only Stripe knows.
  if (stripeAccountId.value) {
    useStaffFetch<{ livemode: boolean }>('/api/stripe/test-connection', { method: 'POST' })
      .then((r) => (stripeLive.value = r.livemode))
      .catch(() => (stripeLive.value = null))
  }
}
onMounted(loadConnections)

// The tab the person started in stays open on "not connected" while they go
// through Stripe in the other one: catch up when they come back to it.
function onReturnToTab() {
  if (document.visibilityState === 'visible' && !loading.value && !stripeAccountId.value) loadConnections()
}
onMounted(() => {
  document.addEventListener('visibilitychange', onReturnToTab)
  window.addEventListener('focus', onReturnToTab)
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onReturnToTab)
  window.removeEventListener('focus', onReturnToTab)
})

const stripeLine = computed(() => {
  if (stripeAccountId.value) {
    const mode = stripeLive.value === null ? '' : stripeLive.value ? t(' · live mode', ' · modo real') : t(' · test mode', ' · modo de prueba')
    return t(`Card · account ${stripeAccountId.value}${mode}`, `Tarjeta · cuenta ${stripeAccountId.value}${mode}`)
  }
  if (stripeOnKeys.value) return t('Card · with your own API keys', 'Tarjeta · con tus propias claves')
  return t('Card: bono instalments, memberships and saved cards.', 'Tarjeta: bonos a plazos, membresías y tarjetas guardadas.')
})

// "successful" is the only state in which GoCardless pays out.
const gcUnverified = computed(() => gocardless.value?.connected && gocardless.value.verificationStatus && gocardless.value.verificationStatus !== 'successful')
const gcActionRequired = computed(() => gcUnverified.value && gocardless.value?.verificationStatus === 'action_required')
const showGoCardless = computed(() => gocardlessFailed.value || gocardless.value?.configured || gocardless.value?.connected)

async function toggleAppPayments(on: boolean) {
  savingAppPayments.value = true
  saveState.value = 'saving'
  const { data, error } = await supabase.from('accounts').update({ stripe_app_payments_enabled: on }).eq('id', store.accountId!).select('id')
  savingAppPayments.value = false
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return
  }
  appPayments.value = on
  saveState.value = 'saved'
}

// --- payment methods ------------------------------------------------------------

// The pickers cache this list; without invalidating, a method added here
// would not appear on a Billing tab until a full page reload.
const { invalidate: invalidatePaymentMethods, displayName: methodLabel } = usePaymentMethods()

const methods = ref<Tables<'payment_methods'>[]>([])
const methodUses = ref<Record<string, number>>({})
const methodsLoading = ref(true)
const newMethod = ref('')
const adding = ref(false)
const addingMethod = ref(false)
const methodError = ref('')

async function loadMethods() {
  // is_system excluded: 'credit' and 'write_off' exist as rows so payments can
  // reference them, but they carry behaviour and renaming or deactivating one
  // would break the forms that special-case them.
  const { data } = await supabase.from('payment_methods').select('*').eq('is_system', false).order('sort_order').order('name')
  methods.value = data ?? []
  invalidatePaymentMethods()
  methodsLoading.value = false
  // How many payments name each method: what decides whether it can be
  // deleted at all (the foreign key refuses a used one).
  const counts = await Promise.all(methods.value.map((m) => supabase.from('payments').select('id', { count: 'exact', head: true }).eq('method', m.key)))
  methodUses.value = Object.fromEntries(methods.value.map((m, i) => [m.id, counts[i]!.count ?? 0]))
}
onMounted(loadMethods)

function usesLabel(m: Tables<'payment_methods'>) {
  const n = methodUses.value[m.id]
  if (n === undefined) return ''
  if (n === 0) return t('Not used', 'Sin usar')
  return n === 1 ? t('1 payment', '1 pago') : t(`${n} payments`, `${n} pagos`)
}

// The key is what gets written to payments.method and never changes again --
// the name is a label staff can re-word whenever they like. Deriving it from
// the name once, here, is what lets "Transferencia bancaria" be renamed to
// "Transferencia" later without orphaning the payments taken under it.
function keyFrom(name: string) {
  const base = name.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return base || 'method'
}

function openAdd() {
  adding.value = true
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="method-new-name"]')?.focus())
}

async function addMethod() {
  methodError.value = ''
  if (!newMethod.value.trim()) return
  addingMethod.value = true
  let key = keyFrom(newMethod.value)
  // credit and write_off are hidden rows, not absent ones: a method called
  // "Credit" collided with them and failed with a raw duplicate-key error.
  const taken = new Set([...methods.value.map((m) => m.key), 'credit', 'write_off'])
  if (taken.has(key)) {
    let n = 2
    while (taken.has(`${key}_${n}`)) n++
    key = `${key}_${n}`
  }
  const { error: insertError } = await supabase.from('payment_methods').insert({
    account_id: store.accountId!,
    key,
    name: newMethod.value.trim(),
    sort_order: methods.value.length,
  })
  addingMethod.value = false
  if (insertError) {
    methodError.value = insertError.message
    return
  }
  newMethod.value = ''
  adding.value = false
  saveState.value = 'saved'
  await loadMethods()
}

async function toggleActive(method: Tables<'payment_methods'>, active: boolean) {
  method.is_active = active
  saveState.value = 'saving'
  const { error } = await supabase.from('payment_methods').update({ is_active: active }).eq('id', method.id)
  if (error) {
    method.is_active = !active
    saveState.value = 'error'
    showToast(error.message, 'error')
    return
  }
  saveState.value = 'saved'
  invalidatePaymentMethods()
}

// Rename, like a room: the pencil opens the name in place.
const renamingId = ref<string | null>(null)
const renameValue = ref('')
function startRename(m: Tables<'payment_methods'>) {
  renamingId.value = m.id
  renameValue.value = methodLabel(m)
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="method-rename-input"]')?.focus())
}
async function saveRename(m: Tables<'payment_methods'>) {
  const name = renameValue.value.trim()
  if (!name || name === methodLabel(m)) {
    renamingId.value = null
    return
  }
  saveState.value = 'saving'
  const { error } = await supabase.from('payment_methods').update({ name }).eq('id', m.id)
  if (error) {
    saveState.value = 'error'
    showToast(error.message, 'error')
    return
  }
  m.name = name
  renamingId.value = null
  saveState.value = 'saved'
  invalidatePaymentMethods()
}

async function removeMethod(method: Tables<'payment_methods'>) {
  methodError.value = ''
  const { error: deleteError } = await supabase.from('payment_methods').delete().eq('id', method.id)
  // Delete is only offered on a method nothing names, but a payment can be
  // taken with it between the count and the click; the foreign key refuses
  // then, and turning it off is the answer that keeps the history.
  if (deleteError) {
    methodError.value = t(
      'This method has payments recorded against it, so it cannot be deleted. Turn it off instead — it disappears from the payment forms and the history stays intact.',
      'Este método tiene pagos registrados, así que no se puede eliminar. Desactívalo en su lugar: desaparece de los formularios de pago y el historial se mantiene.',
    )
  }
  await loadMethods()
}

const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40'
const inputClass = UI_CONTROL_CLASS
const hint = 'text-[13px] leading-snug text-ink-500'
const h2 = 'text-[16px] font-medium text-ink-900'
const row = 'flex min-h-[56px] items-center gap-3 border-t border-line-row py-2'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Payments', 'Pagos')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-10" data-cy="payments-settings" :data-ready="methodsLoading || loading ? undefined : 'true'">
          <header class="flex flex-col gap-1.5">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Payments', 'Pagos') }}</h2>
            <p :class="hint">{{ t('How money comes in: the methods a payment is recorded with, and the automatic charges.', 'Cómo entra el dinero: los métodos con los que se registra un pago y los cobros automáticos.') }}</p>
          </header>

          <!-- Payment methods -->
          <section aria-labelledby="h-methods">
            <div class="flex flex-col gap-1 pb-3">
              <h3 id="h-methods" :class="h2">{{ t('Payment methods', 'Métodos de pago') }}</h3>
              <p :class="hint">{{ t('What is picked when a payment is recorded. Turning one off stops offering it; its payments stay as they are.', 'Lo que se elige al registrar un pago. Apagar uno deja de ofrecerlo; sus pagos se quedan como están.') }}</p>
            </div>

            <template v-if="methodsLoading">
              <div v-for="i in 3" :key="i" :class="row"><UiSkeleton class="h-4 w-32 rounded-ctlSm" /></div>
            </template>

            <div v-for="m in methods" :key="m.id" data-cy="method-row" :class="row">
              <form v-if="renamingId === m.id" class="flex min-w-0 flex-1 items-center gap-1.5" @submit.prevent="saveRename(m)">
                <input v-model="renameValue" data-cy="method-rename-input" type="text" maxlength="40" :aria-label="t('Method name', 'Nombre del método')" :class="[inputClass, 'w-full max-w-[280px]']" @keydown.esc="renamingId = null" />
                <button type="submit" data-cy="method-rename-save" :class="iconBtn" :aria-label="t('Save', 'Guardar')" :title="t('Save', 'Guardar')">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                </button>
                <button type="button" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="renamingId = null">
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                </button>
              </form>
              <template v-else>
                <span class="min-w-0 flex-1 truncate text-[14.5px]" :class="m.is_active ? 'text-ink-900' : 'text-ink-500'" data-cy="method-name">{{ methodLabel(m) }}</span>
                <span class="text-[13px] text-ink-500" data-cy="method-uses">{{ usesLabel(m) }}</span>
                <button type="button" data-cy="method-rename" :class="iconBtn" :aria-label="t(`Rename ${methodLabel(m)}`, `Renombrar ${methodLabel(m)}`)" :title="t('Rename', 'Renombrar')" @click="startRename(m)">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                </button>
              </template>
              <button
                v-if="methodUses[m.id] === 0 && renamingId !== m.id"
                type="button"
                data-cy="method-delete"
                :class="iconBtn"
                :aria-label="t(`Delete ${methodLabel(m)}`, `Eliminar ${methodLabel(m)}`)"
                :title="t('Delete', 'Eliminar')"
                @click="removeMethod(m)"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
              </button>
              <button
                type="button"
                role="switch"
                data-cy="method-active"
                :aria-checked="m.is_active"
                :aria-label="t(`Offer ${methodLabel(m)}`, `Ofrecer ${methodLabel(m)}`)"
                class="relative ml-1 h-[26px] w-11 shrink-0 rounded-full"
                :class="m.is_active ? 'bg-ink-900' : 'bg-toggle-off'"
                @click="toggleActive(m, !m.is_active)"
              >
                <span class="absolute left-[3px] top-[3px] h-5 w-5 rounded-full bg-surface shadow-card transition-transform" :class="m.is_active ? 'translate-x-[18px]' : 'translate-x-0'" />
              </button>
            </div>

            <form v-if="adding" :class="[row, 'border-b']" @submit.prevent="addMethod">
              <input
                v-model="newMethod"
                data-cy="method-new-name"
                type="text"
                maxlength="40"
                :placeholder="t('e.g. Cheque', 'p. ej. Cheque')"
                :aria-label="t('New payment method', 'Nuevo método de pago')"
                :class="[inputClass, 'min-w-0 flex-1 max-w-[280px]']"
                @keydown.esc="adding = false"
              />
              <UiBtn type="submit" data-cy="method-add" :disabled="addingMethod || !newMethod.trim()">{{ addingMethod ? t('Adding…', 'Añadiendo…') : t('Add', 'Añadir') }}</UiBtn>
              <button type="button" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="adding = false">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
              </button>
            </form>
            <button v-else type="button" data-cy="method-add-open" :class="[row, 'w-full border-b text-left text-[14px] text-ink-500 hover:text-ink-900']" @click="openAdd">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              {{ t('Add method', 'Añadir método') }}
            </button>
            <p v-if="methodError" class="pt-2 text-[13px] text-danger-text" data-cy="method-error">{{ methodError }}</p>
          </section>

          <!-- Automatic charges: status only; managed in Integrations -->
          <section id="collections" aria-labelledby="h-collections" class="scroll-mt-4">
            <div class="flex flex-col gap-1 pb-3">
              <h3 id="h-collections" :class="h2">{{ t('Automatic charges', 'Cobros automáticos') }}</h3>
              <p :class="hint">{{ t('They charge the patient on a schedule, without anyone at the desk doing it: bono instalments, memberships and saved cards.', 'Cobran al paciente según un calendario, sin que nadie en recepción lo haga: bonos a plazos, membresías y tarjetas guardadas.') }}</p>
            </div>

            <p v-if="stripeJustConnected" data-cy="stripe-connected-banner" class="border-t border-line-row py-2.5 text-[13px] text-success-text">
              {{ t('Stripe account connected.', 'Cuenta de Stripe conectada.') }}
              <template v-if="returnedFromStripe">{{ t('You can close this tab: the one you started from is up to date.', 'Puedes cerrar esta pestaña: la que dejaste abierta ya está actualizada.') }}</template>
            </p>
            <p v-if="stripeError" class="border-t border-line-row py-2.5 text-[13px] text-danger-text">{{ stripeError }}</p>
            <p v-if="gocardlessJustConnected" class="border-t border-line-row py-2.5 text-[13px] text-success-text" data-cy="gocardless-connected">
              {{ t('GoCardless account connected. Next, match your patients’ direct debits in Settings › Import.', 'Cuenta de GoCardless conectada. Ahora empareja las domiciliaciones de tus pacientes en Ajustes › Importar.') }}
            </p>
            <p v-if="gocardlessError" class="border-t border-line-row py-2.5 text-[13px] text-danger-text" data-cy="gocardless-error">{{ gocardlessError }}</p>

            <div :class="[row, 'min-h-[64px]']" data-cy="stripe-section">
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="text-[14.5px] text-ink-900">Stripe</span>
                <span class="truncate text-[13px] text-ink-500">{{ stripeLine }}</span>
              </span>
              <UiSkeleton v-if="loading" class="h-4 w-20 rounded-ctlSm" />
              <span v-else class="flex items-center gap-1.5 text-[13.5px]" :class="stripeAccountId || stripeOnKeys ? 'text-ink-900' : 'text-ink-500'" data-cy="stripe-status">
                <span class="h-[7px] w-[7px] rounded-full" :class="stripeAccountId || stripeOnKeys ? 'bg-success-accent' : 'bg-toggle-off'" aria-hidden="true" />
                {{ stripeAccountId ? t('Connected', 'Conectado') : stripeOnKeys ? t('Using API keys', 'Con claves de API') : t('Not connected', 'Sin conectar') }}
              </span>
              <NuxtLink to="/settings/integrations" :class="iconBtn" data-cy="stripe-open" :aria-label="t('Open Stripe in Integrations', 'Abrir Stripe en Integraciones')" :title="t('Open in Integrations', 'Abrir en Integraciones')">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
              </NuxtLink>
            </div>

            <div v-if="!loading && (stripeAccountId || stripeOnKeys)" :class="row" data-cy="stripe-subscriptions-row">
              <span class="flex min-w-0 flex-1 items-center gap-1 text-[14.5px] text-ink-900">
                {{ t('Subscriptions you already had in Stripe', 'Suscripciones que ya tenías en Stripe') }}
                <UiInfoTip :text="t('Pairs each subscription in your Stripe account with its patient and membership, and keeps them in step from then on.', 'Empareja cada suscripción de tu cuenta de Stripe con su paciente y su membresía, y las mantiene al día a partir de entonces.')" />
              </span>
              <UiBtn variant="ghost" data-cy="stripe-subscriptions-open" @click="pairingStripe = true">{{ t('Pair', 'Emparejar') }}</UiBtn>
            </div>

            <div v-if="showGoCardless || loading" :class="[row, 'min-h-[64px]']" data-cy="gocardless-section">
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="text-[14.5px] text-ink-900">GoCardless</span>
                <span v-if="gocardless?.connected" class="truncate text-[13px] text-ink-500">
                  <span v-if="gocardless.organisationName" data-cy="gocardless-organisation-name">{{ gocardless.organisationName }}</span>
                  <template v-if="gocardless.organisationName"> · </template>
                  <span data-cy="gocardless-organisation-id">{{ gocardless.organisationId }}</span>
                  <template v-if="gocardless.environment === 'sandbox'"> · {{ t('test mode', 'modo de prueba') }}</template>
                </span>
                <span v-else-if="gocardlessFailed" class="text-[13px] text-danger-text" data-cy="gocardless-load-error">{{ t('Could not check the connection. Collections are not affected.', 'No se pudo comprobar la conexión. Los cobros no se ven afectados.') }}</span>
                <span v-else :class="hint">{{ t('SEPA direct debit for memberships.', 'Domiciliación SEPA de las membresías.') }}</span>
                <span v-if="gocardless?.revokedElsewhere" class="text-[13px] text-warning-text">{{ t('Disconnected from your GoCardless dashboard. Connect again to keep collecting.', 'Se desconectó desde tu panel de GoCardless. Vuelve a conectar para seguir cobrando.') }}</span>
                <span v-if="gcActionRequired" class="text-[13px] text-warning-text" data-cy="gocardless-unverified">
                  {{ t('GoCardless needs more information before it can collect.', 'GoCardless necesita más información antes de poder cobrar.') }}
                  <a v-if="gocardless?.verifyUrl" :href="gocardless.verifyUrl" class="underline underline-offset-[3px]" data-cy="gocardless-verify">{{ t('Verify in GoCardless', 'Verificar en GoCardless') }}</a>
                </span>
                <span v-else-if="gcUnverified" class="text-[13px] text-ink-500" data-cy="gocardless-unverified">{{ t('GoCardless is reviewing this account; it updates by itself.', 'GoCardless está revisando esta cuenta; se actualiza solo.') }}</span>
              </span>
              <UiSkeleton v-if="loading" class="h-4 w-20 rounded-ctlSm" />
              <span v-else class="flex items-center gap-1.5 text-[13.5px]" :class="gocardless?.connected ? 'text-ink-900' : 'text-ink-500'" data-cy="gocardless-status">
                <span class="h-[7px] w-[7px] rounded-full" :class="gcUnverified ? 'bg-warning-accent' : gocardless?.connected ? 'bg-success-accent' : 'bg-toggle-off'" aria-hidden="true" />
                {{ gcActionRequired ? t('Verification needed', 'Falta verificar') : gcUnverified ? t('Pending verification', 'Pendiente de verificar') : gocardless?.connected ? t('Connected', 'Conectado') : gocardlessFailed ? t('Unavailable', 'No disponible') : t('Not connected', 'Sin conectar') }}
              </span>
              <NuxtLink to="/settings/integrations" :class="iconBtn" data-cy="gocardless-open" :aria-label="t('Open GoCardless in Integrations', 'Abrir GoCardless en Integraciones')" :title="t('Open in Integrations', 'Abrir en Integraciones')">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
              </NuxtLink>
            </div>

            <!-- Last, and only once Stripe can take the money. -->
            <div v-if="!loading && (stripeAccountId || stripeOnKeys)" :class="[row, 'border-b']" data-cy="stripe-app-payments">
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span id="app-payments-title" class="text-[14.5px] text-ink-900">{{ t('Patients pay their visits from the app', 'Los pacientes pagan sus visitas desde la app') }}</span>
                <span :class="hint">{{ t('With the card they save in the app, before or after the visit. Not offered to anyone with a bono.', 'Con la tarjeta que guardan en la app, antes o después de la visita. No se ofrece a quien tiene bono.') }}</span>
              </span>
              <button
                type="button"
                role="switch"
                data-cy="stripe-app-payments-toggle"
                :aria-checked="appPayments"
                aria-labelledby="app-payments-title"
                :disabled="savingAppPayments"
                class="relative h-[26px] w-11 shrink-0 rounded-full disabled:opacity-60"
                :class="appPayments ? 'bg-ink-900' : 'bg-toggle-off'"
                @click="toggleAppPayments(!appPayments)"
              >
                <span class="absolute left-[3px] top-[3px] h-5 w-5 rounded-full bg-surface shadow-card transition-transform" :class="appPayments ? 'translate-x-[18px]' : 'translate-x-0'" />
              </button>
            </div>
            <div v-else class="border-b border-line-row" />
            <!-- Tap to Pay: the phone as the card reader, per clinic. -->
            <SettingsTapToPay v-if="!loading && (stripeAccountId || stripeOnKeys)" class="border-b border-line-row" :connect-account="!!stripeAccountId" @saving="saveState = $event" />
          </section>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />
    <UiSheet v-if="pairingStripe" :title="t('Subscriptions you already had in Stripe', 'Suscripciones que ya tenías en Stripe')" width="lg" cy="stripe-subscriptions-panel" @close="pairingStripe = false">
      <ImportStripeSubscriptions />
    </UiSheet>
  </div>
</template>
