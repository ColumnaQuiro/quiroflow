<script setup lang="ts">
// «Configurar a mano»: WhatsApp from a clinic's own Meta app, in a panel off
// its row in Settings › Integraciones (it was the bottom of Settings ›
// WhatsApp › Conexión). How the first clinic was connected, and the only
// route on a deployment without Embedded Signup.
//
// Saved with its own button rather than as it is typed: the two ids only
// work together, and the token and app secret are write-only -- a field left
// empty keeps what is stored.
const emit = defineEmits<{ close: []; saved: [] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const loading = ref(true)
const saving = ref(false)
const phoneNumberId = ref('')
const businessAccountId = ref('')
const accessToken = ref('')
const appSecret = ref('')
const hasStoredToken = ref(false)
const hasStoredAppSecret = ref(false)

// Set only after mount: the URL is the browser's own origin.
const webhookUrl = ref('')

onMounted(async () => {
  webhookUrl.value = `${window.location.origin}/api/whatsapp/webhook`
  const [{ data }, tokens, secret] = await Promise.all([
    supabase.from('accounts').select('whatsapp_phone_number_id, whatsapp_business_account_id').eq('id', store.accountId!).maybeSingle(),
    useStaffFetch<{ whatsapp: boolean }>('/api/whatsapp/tokens').catch(() => ({ whatsapp: false })),
    useStaffFetch<{ configured: boolean }>('/api/whatsapp/app-secret').catch(() => ({ configured: false })),
  ])
  phoneNumberId.value = data?.whatsapp_phone_number_id ?? ''
  businessAccountId.value = data?.whatsapp_business_account_id ?? ''
  hasStoredToken.value = tokens.whatsapp
  hasStoredAppSecret.value = secret.configured
  loading.value = false
})

// Each id routes inbound messages to exactly one account, so the database
// refuses one another account already holds (accounts_whatsapp_phone_number_id_key),
// in words that tell a clinic nothing about what to do.
function saveErrorMessage(error: { code?: string; message: string }) {
  if (error.code === '23505' && error.message.includes('whatsapp_phone_number_id')) {
    return t('This WhatsApp number is already connected to another QuiroFlow account. Disconnect it there first.', 'Este número de WhatsApp ya está conectado a otra cuenta de QuiroFlow. Desconéctalo allí primero.')
  }
  return error.message
}

async function save() {
  saving.value = true
  try {
    const { error } = await supabase
      .from('accounts')
      .update({ whatsapp_phone_number_id: phoneNumberId.value.trim() || null, whatsapp_business_account_id: businessAccountId.value.trim() || null })
      .eq('id', store.accountId!)
    if (error) {
      showToast(saveErrorMessage(error), 'error')
      return
    }
    // Through the server, into account_secrets: not a column every member of the clinic can read.
    if (accessToken.value.trim()) {
      try {
        await useStaffFetch('/api/whatsapp/tokens', { method: 'PUT', body: { whatsapp: accessToken.value.trim() } })
      } catch (e: any) {
        showToast(e?.data?.statusMessage ?? e?.statusMessage ?? t('Could not save the access token', 'No se pudo guardar el token de acceso'), 'error')
        return
      }
    }
    if (appSecret.value.trim()) {
      try {
        await useStaffFetch('/api/whatsapp/app-secret', { method: 'POST', body: { appSecret: appSecret.value.trim() } })
      } catch (e: any) {
        showToast(e?.data?.statusMessage ?? e?.statusMessage ?? t('Could not save the app secret', 'No se pudo guardar el secreto de la app'), 'error')
        return
      }
    }
    showToast(t('Saved', 'Guardado'))
    emit('saved')
  } finally {
    saving.value = false
  }
}

const inputClass = 'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-500 focus:outline-none'
const row = 'flex flex-col gap-1.5 border-t border-line-row py-3.5'
</script>

<template>
  <SettingsSidePanel :title="t('Set up by hand', 'Configurar a mano')" cy="whatsapp-manual" @close="emit('close')">
    <p class="text-[13.5px] leading-snug text-ink-500">
      {{ t('With your own Meta app: a Phone Number ID, a WhatsApp Business Account ID and a permanent access token from it, plus its App Secret.', 'Con tu propia app de Meta: un ID de número de teléfono, un ID de cuenta de WhatsApp Business y un token de acceso permanente de ella, además de su secreto.') }}
    </p>
    <UiSkeleton v-if="loading" class="h-48 w-full rounded-card" />
    <form v-else class="flex flex-col" data-cy="whatsapp-manual-form" @submit.prevent="save">
      <label :class="row">
        <span class="text-[14.5px] text-ink-900">{{ t('Phone Number ID', 'ID del número de teléfono') }}</span>
        <input id="wa-phone" v-model="phoneNumberId" type="text" autocomplete="off" :class="[inputClass, 'tabular-nums']" />
      </label>
      <label :class="row">
        <span class="text-[14.5px] text-ink-900">{{ t('WhatsApp Business Account ID', 'ID de la cuenta de WhatsApp Business') }}</span>
        <input id="wa-waba" v-model="businessAccountId" type="text" autocomplete="off" :class="[inputClass, 'tabular-nums']" />
      </label>
      <label :class="row">
        <span class="text-[14.5px] text-ink-900">{{ t('Access token', 'Token de acceso') }}</span>
        <span class="text-[13px] text-ink-500">{{ t('From your Meta Business account. Left empty, the one stored stays.', 'De tu cuenta de Meta Business. Si lo dejas vacío, se queda el guardado.') }}</span>
        <input id="wa-token" v-model="accessToken" type="password" autocomplete="off" :placeholder="hasStoredToken ? '••••••••••••••••••••' : ''" :class="inputClass" />
      </label>
      <label :class="row">
        <span class="text-[14.5px] text-ink-900">{{ t('Meta App Secret', 'Secreto de la app de Meta') }}</span>
        <span class="text-[13px] leading-snug text-ink-500">{{ t('Meta App dashboard → Settings → Basic → App Secret. Needed so incoming webhooks can be verified as genuinely from Meta; without it, replies and delivery status are ignored.', 'Panel de la app de Meta → Configuración → Básica → Secreto de la app. Necesario para verificar que los webhooks vienen de Meta; sin él, se ignoran las respuestas y el estado de entrega.') }}</span>
        <input id="wa-secret" v-model="appSecret" type="password" autocomplete="off" :placeholder="hasStoredAppSecret ? '••••••••••••••••••••' : ''" :class="inputClass" />
        <span class="text-[13px]" :class="hasStoredAppSecret ? 'text-ink-500' : 'text-warning-text'" data-cy="whatsapp-app-secret-state">{{ hasStoredAppSecret ? t('One is stored.', 'Hay uno guardado.') : t('None stored yet.', 'Todavía no hay ninguno guardado.') }}</span>
      </label>
      <!-- The webhook the clinic's own app posts to. The platform app's is QuiroFlow's to set. -->
      <div :class="[row, 'border-b']" data-cy="whatsapp-webhook">
        <span class="text-[14.5px] text-ink-900">{{ t('Webhook', 'Webhook') }}</span>
        <span class="text-[13px] leading-snug text-ink-500">
          {{ t('In your Meta app, under WhatsApp → Configuration, point the webhook here and subscribe it to messages. Replies and delivery status only arrive with the App Secret above stored.', 'En tu app de Meta, en WhatsApp → Configuración, apunta el webhook aquí y suscríbelo a messages. Las respuestas y el estado de entrega solo llegan con el secreto de la app de arriba guardado.') }}
        </span>
        <code class="mt-1 block overflow-x-auto rounded-ctlSm bg-surface-subtle px-2 py-1 text-[12px] text-ink-600">{{ webhookUrl }}</code>
      </div>
      <div class="pt-5">
        <UiBtn type="submit" variant="primary" :disabled="saving" data-cy="whatsapp-manual-save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
      </div>
    </form>
  </SettingsSidePanel>
</template>
