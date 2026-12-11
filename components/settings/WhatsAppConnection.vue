<script setup lang="ts">
// What WhatsApp's row in Settings › Integraciones opens: connecting with
// Meta (and reconnecting), «Configurar a mano», and disconnecting. All three
// were on Settings › WhatsApp › Conexión, which is gone (canvas 3): a
// connection is made and managed where every other one is.
//
// The row calls open() through the component's ref.

const props = defineProps<{ connected: boolean; businessAppSince: string | null; number: string | null }>()
const emit = defineEmits<{ changed: [] }>()

const t = useT()
const { showToast } = useToast()

const panel = ref<'connect' | 'manual' | null>(null)
const confirmingDisconnect = ref(false)
const disconnecting = ref(false)

// The manual route is offered beside Meta's button to a clinic that already
// runs its own app (it has an app secret stored), or where there is no
// button; everyone else connects with the button, and a form of ids and
// tokens beside it only invites pasting the wrong thing. Connected clinics
// find it in the row's ⋯ either way.
const runtimeConfig = useRuntimeConfig()
const embeddedSignupAvailable = Boolean(runtimeConfig.public.metaPlatformAppId && runtimeConfig.public.metaEmbeddedSignupConfigId)
const ownApp = ref(false)
async function open(what: 'connect' | 'manual' | 'disconnect') {
  if (what === 'disconnect') {
    confirmingDisconnect.value = true
    return
  }
  if (what === 'connect' && !embeddedSignupAvailable) what = 'manual'
  panel.value = what
  if (what === 'connect' && !props.connected) {
    ownApp.value = await useStaffFetch<{ configured: boolean }>('/api/whatsapp/app-secret').then(
      (s) => s.configured,
      () => false,
    )
  }
}

function changed() {
  panel.value = null
  emit('changed')
}

async function disconnect() {
  disconnecting.value = true
  try {
    await useStaffFetch('/api/whatsapp/connection', { method: 'DELETE' })
    confirmingDisconnect.value = false
    showToast(t('WhatsApp disconnected.', 'WhatsApp desconectado.'), 'success')
    emit('changed')
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('Could not disconnect.', 'No se pudo desconectar.'), 'error')
  } finally {
    disconnecting.value = false
  }
}

defineExpose({ open })
</script>

<template>
  <SettingsSidePanel v-if="panel === 'connect'" :title="props.connected ? t('Reconnect WhatsApp', 'Volver a conectar WhatsApp') : t('Connect WhatsApp', 'Conectar WhatsApp')" cy="whatsapp-connect-panel" @close="panel = null">
    <SettingsWhatsAppConnectCard :connected-waba-id="props.connected ? 'connected' : null" :business-app-since="props.businessAppSince" @connected="changed" />
    <button v-if="!props.connected && ownApp" type="button" class="self-start text-[13.5px] text-ink-500 underline underline-offset-[3px] hover:text-ink-900" data-cy="whatsapp-open-manual" @click="panel = 'manual'">
      {{ t('Set up by hand, with your own Meta app', 'Configurar a mano, con tu propia app de Meta') }}
    </button>
  </SettingsSidePanel>

  <SettingsWhatsAppManualSetup v-if="panel === 'manual'" @close="panel = null" @saved="changed" />

  <UiConfirmDialog
    v-if="confirmingDisconnect"
    tone="danger"
    :title="t('Disconnect WhatsApp?', '¿Desconectar WhatsApp?')"
    :confirm-label="disconnecting ? t('Disconnecting…', 'Desconectando…') : t('Disconnect', 'Desconectar')"
    :cancel-label="t('Cancel', 'Cancelar')"
    :busy="disconnecting"
    @confirm="disconnect"
    @cancel="confirmingDisconnect = false"
  >
    <p class="text-[13.5px] leading-snug text-ink-700">
      {{
        t(
          `Confirmations, reminders and every other WhatsApp message stop going out, and new messages to ${props.number || 'the number'} stop arriving in the Inbox. Conversations and templates already here stay.`,
          `Las confirmaciones, los recordatorios y cualquier otro WhatsApp dejan de salir, y los mensajes nuevos al ${props.number || 'número'} dejan de llegar a la Bandeja. Las conversaciones y las plantillas que ya están aquí se quedan.`,
        )
      }}
    </p>
  </UiConfirmDialog>
</template>
