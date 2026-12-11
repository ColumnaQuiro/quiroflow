<script setup lang="ts">
// The ⋯ on the Stripe and GoCardless cards in Settings › Integraciones: what
// used to be buttons under each connection on Settings › Pagos (canvas 2,
// 11 Dec 2026). Pagos now only says whether each one is connected and links
// here; managing the connection is an Integraciones job, like every other
// outside service's.
//
// Stripe: test the connection, paste the clinic's own API keys instead of
// Connect, disconnect. GoCardless: match the patients' direct debits,
// disconnect.
const props = defineProps<{
  provider: 'stripe' | 'gocardless'
  /** Connected through Connect (Stripe) or OAuth (GoCardless): what Test and Disconnect act on. */
  connected: boolean
}>()
const emit = defineEmits<{ changed: [] }>()

const t = useT()
const store = useAccountStore()
const supabase = useSupabaseClient()
const { showToast } = useToast()

const open = ref(false)
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
function close(restoreFocus = true) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) trigger.value?.focus()
}
function onPointerDown(event: PointerEvent) {
  if (open.value && !root.value?.contains(event.target as Node)) close(false)
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') close()
}
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown)
  document.removeEventListener('keydown', onKeydown)
})

const name = computed(() => (props.provider === 'stripe' ? 'Stripe' : 'GoCardless'))

// --- Stripe: test --------------------------------------------------------------
const testing = ref(false)
async function testConnection() {
  close(false)
  testing.value = true
  try {
    const res = await useStaffFetch<{ livemode: boolean }>('/api/stripe/test-connection', { method: 'POST' })
    showToast(res.livemode ? t('Stripe answers — live mode.', 'Stripe responde — modo real.') : t('Stripe answers — test mode.', 'Stripe responde — modo de prueba.'))
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('Stripe did not answer.', 'Stripe no ha respondido.'), 'error', 8000)
  } finally {
    testing.value = false
  }
}

// --- Stripe: own API keys --------------------------------------------------------
const keysOpen = ref(false)
const publishableKey = ref('')
const secretKey = ref('')
const webhookSecret = ref('')
const hasStoredSecretKey = ref(false)
const hasStoredWebhookSecret = ref(false)
const savingKeys = ref(false)
const webhookUrl = computed(() => (import.meta.client ? `${window.location.origin}/api/stripe/webhook/${store.accountId}` : ''))

async function openKeys() {
  close(false)
  keysOpen.value = true
  const { data } = await supabase.from('accounts').select('stripe_publishable_key').eq('id', store.accountId!).maybeSingle()
  publishableKey.value = data?.stripe_publishable_key ?? ''
  // The secrets are not readable from the browser; this only says whether each is set.
  try {
    const status = await useStaffFetch<{ stripeSecretKey: boolean; stripeWebhookSecret: boolean }>('/api/stripe/secrets')
    hasStoredSecretKey.value = status.stripeSecretKey
    hasStoredWebhookSecret.value = status.stripeWebhookSecret
  } catch {
    hasStoredSecretKey.value = false
    hasStoredWebhookSecret.value = false
  }
}

async function saveKeys() {
  savingKeys.value = true
  const { error } = await supabase.from('accounts').update({ stripe_publishable_key: publishableKey.value.trim() || null }).eq('id', store.accountId!)
  if (error) {
    savingKeys.value = false
    showToast(error.message, 'error')
    return
  }
  // Separate endpoint: the browser cannot write these columns at all.
  if (secretKey.value.trim() || webhookSecret.value.trim()) {
    try {
      await useStaffFetch('/api/stripe/secrets', { method: 'POST', body: { secretKey: secretKey.value.trim(), webhookSecret: webhookSecret.value.trim() } })
    } catch (e: any) {
      savingKeys.value = false
      showToast(e?.data?.statusMessage ?? e?.statusMessage ?? t('Could not save the Stripe keys', 'No se pudieron guardar las claves de Stripe'), 'error')
      return
    }
  }
  savingKeys.value = false
  secretKey.value = ''
  webhookSecret.value = ''
  keysOpen.value = false
  showToast(t('Saved', 'Guardado'))
  emit('changed')
}

// --- disconnect --------------------------------------------------------------
const disconnectOpen = ref(false)
const disconnecting = ref(false)
async function disconnect() {
  disconnecting.value = true
  try {
    // Through the server, which also revokes QuiroFlow's access at the provider.
    await useStaffFetch(props.provider === 'stripe' ? '/api/stripe/connect/disconnect' : '/api/gocardless/disconnect', { method: 'POST' })
    disconnectOpen.value = false
    emit('changed')
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? e?.message ?? t(`${name.value} is still connected.`, `${name.value} sigue conectado.`), 'error')
  } finally {
    disconnecting.value = false
  }
}

const itemClass = 'block w-full px-3 py-2 text-left text-[13.5px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle touch:py-3'
const inputClass = 'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
</script>

<template>
  <div ref="root" class="relative inline-flex">
    <button
      ref="trigger"
      type="button"
      :aria-label="t(`More for ${name}`, `Más de ${name}`)"
      :title="t(`More for ${name}`, `Más de ${name}`)"
      :aria-expanded="open"
      aria-haspopup="menu"
      :disabled="testing"
      :data-cy="`integration-menu-${provider}`"
      class="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40 touch:h-11 touch:w-11"
      @click.stop="open = !open"
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="h-[16px] w-[16px]"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
    </button>

    <div v-if="open" role="menu" class="absolute right-0 top-full z-20 mt-1 w-[220px] rounded-card border border-line bg-surface py-1 shadow-popover">
      <template v-if="provider === 'stripe'">
        <button v-if="connected" type="button" role="menuitem" :class="itemClass" data-cy="stripe-test" @click="testConnection">{{ t('Test connection', 'Probar conexión') }}</button>
        <button type="button" role="menuitem" :class="itemClass" data-cy="stripe-own-keys" @click="openKeys">{{ t('Use own API keys', 'Usar claves propias') }}</button>
      </template>
      <NuxtLink v-else-if="connected" role="menuitem" to="/settings/import?source=practicehub&type=gocardless" :class="itemClass" data-cy="gocardless-import-link" @click="close(false)">
        {{ t('Match direct debits', 'Emparejar domiciliaciones') }}
      </NuxtLink>
      <button v-if="connected" type="button" role="menuitem" :class="[itemClass, '!text-danger-text']" :data-cy="`${provider}-disconnect`" @click="close(false); disconnectOpen = true">
        {{ t('Disconnect', 'Desconectar') }}
      </button>
    </div>

    <UiConfirmDialog
      v-if="disconnectOpen"
      tone="danger"
      :title="provider === 'stripe' ? t('Disconnect Stripe?', '¿Desconectar Stripe?') : t('Disconnect GoCardless?', '¿Desconectar GoCardless?')"
      :confirm-label="disconnecting ? t('Disconnecting…', 'Desconectando…') : t('Disconnect', 'Desconectar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="disconnecting"
      @confirm="disconnect"
      @cancel="disconnectOpen = false"
    >
      <p v-if="provider === 'stripe'" class="text-[14px] leading-snug text-ink-700">
        {{ t('Schedules already running keep running on Stripe, but QuiroFlow cannot charge new cards until you connect again.', 'Los calendarios que ya están en marcha siguen en Stripe, pero QuiroFlow no puede cobrar tarjetas nuevas hasta que vuelvas a conectar.') }}
      </p>
      <p v-else class="text-[14px] leading-snug text-ink-700">
        {{ t('Your patients’ mandates are not touched, so nobody has to sign again. But direct debits QuiroFlow set up keep collecting in GoCardless, and QuiroFlow will no longer record those payments. Cancel them first if that is what you want.', 'Las domiciliaciones de tus pacientes no se tocan, así que nadie tendrá que volver a firmar. Pero los cobros que QuiroFlow programó siguen cobrándose en GoCardless y QuiroFlow dejará de registrarlos. Cancélalos antes si es lo que quieres.') }}
      </p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="keysOpen"
      :title="t('Your own Stripe API keys', 'Tus propias claves de Stripe')"
      :confirm-label="savingKeys ? t('Saving…', 'Guardando…') : t('Save keys', 'Guardar claves')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="savingKeys"
      @confirm="saveKeys"
      @cancel="keysOpen = false"
    >
      <form class="flex flex-col gap-3" data-cy="stripe-keys-form" @submit.prevent="saveKeys">
        <p class="text-[13px] text-ink-500">{{ t('Instead of Connect. Prefer "Connect with Stripe" when you can.', 'En lugar de conectar. Mejor «Conectar con Stripe» cuando sea posible.') }}</p>
        <label class="flex flex-col gap-1.5 text-[13.5px] text-ink-900">
          {{ t('Publishable key', 'Clave publicable') }}
          <input v-model="publishableKey" type="text" placeholder="pk_test_…" :class="inputClass" />
        </label>
        <label class="flex flex-col gap-1.5 text-[13.5px] text-ink-900">
          {{ t('Secret key', 'Clave secreta') }}
          <input v-model="secretKey" type="password" autocomplete="off" :placeholder="hasStoredSecretKey ? '••••••••••••••••••••' : 'sk_test_…'" :class="inputClass" />
        </label>
        <label class="flex flex-col gap-1.5 text-[13.5px] text-ink-900">
          {{ t('Webhook signing secret', 'Secreto de firma del webhook') }}
          <input v-model="webhookSecret" type="password" autocomplete="off" :placeholder="hasStoredWebhookSecret ? '••••••••••••••••••••' : 'whsec_…'" :class="inputClass" />
        </label>
        <p class="text-[12.5px] leading-relaxed text-ink-500">
          {{ t('Register this URL in your Stripe dashboard under', 'Registra esta URL en tu panel de Stripe en') }} <strong class="font-medium">Developers → Webhooks</strong>, {{ t('listening for', 'escuchando') }}
          <code>invoice.paid</code>, <code>invoice.payment_failed</code>, <code>subscription_schedule.updated</code>, <code>subscription_schedule.released</code>, <code>subscription_schedule.canceled</code> {{ t('and', 'y') }} <code>setup_intent.succeeded</code>.
          <code class="mt-2 block overflow-x-auto border-t border-line-row pt-2 text-ink-700">{{ webhookUrl }}</code>
        </p>
      </form>
    </UiConfirmDialog>
  </div>
</template>
