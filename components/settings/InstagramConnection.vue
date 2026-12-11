<script setup lang="ts">
// Connecting, reconnecting and disconnecting Instagram and Messenger, from
// their one row in Settings › Integraciones (it was Settings › Instagram y
// Messenger, which now redirects there). They are one connection: the
// Facebook Page the Instagram account is linked to. Its token sends both,
// and its `messages` subscription delivers both.
//
// Renders only what the row needs on top of it -- the "which account?"
// choice and the disconnect confirmation. The row calls connect() and
// askDisconnect() through the component's ref.

interface ConnectResult {
  connected: boolean
  instagramUserId?: string
  username?: string | null
  pageName?: string | null
  messengerPageId?: string | null
  choose?: { instagramUserId: string; username: string | null; pageName: string | null }[]
  ticket?: string
}

const props = defineProps<{ handle: string | null }>()
const emit = defineEmits<{ changed: [] }>()

const t = useT()
const { showToast } = useToast()
const meta = useFacebookPageConnect('instagram')

const connecting = ref(false)
// Set when one grant reached several Instagram accounts: the clinic picks,
// and the ticket carries the rest back to the server.
const choices = ref<NonNullable<ConnectResult['choose']>>([])
const ticket = ref('')
const confirmingDisconnect = ref(false)
const disconnecting = ref(false)

async function connect() {
  if (connecting.value) return
  connecting.value = true
  choices.value = []
  try {
    const code = await meta.launch()
    const result = await useStaffFetch<ConnectResult>('/api/meta/instagram/connect', { method: 'POST', body: { code } })
    if (result.choose?.length && result.ticket) {
      choices.value = result.choose
      ticket.value = result.ticket
      return
    }
    done(result)
  } catch (err: any) {
    // Closing Meta's dialog is not a failure (see WhatsAppConnectCard).
    if (err?.message === 'CANCELLED') return
    failed(err)
  } finally {
    connecting.value = false
  }
}

async function pick(instagramUserId: string) {
  connecting.value = true
  try {
    const result = await useStaffFetch<ConnectResult>('/api/meta/instagram/connect', { method: 'POST', body: { ticket: ticket.value, instagramUserId } })
    choices.value = []
    ticket.value = ''
    done(result)
  } catch (err: any) {
    failed(err)
  } finally {
    connecting.value = false
  }
}

function failed(err: any) {
  // Meta's own reason, for longer than a toast usually stays: it is often the only clue to what to do next.
  showToast(err?.data?.statusMessage ?? err?.message ?? t('Could not connect Instagram.', 'No se pudo conectar Instagram.'), 'error', 10_000)
}

function done(result: ConnectResult) {
  const who = result.username ? `@${result.username}` : result.instagramUserId
  showToast(t(`Instagram connected: ${who}.`, `Instagram conectado: ${who}.`), 'success')
  emit('changed')
}

async function disconnect() {
  disconnecting.value = true
  try {
    await useStaffFetch('/api/meta/instagram', { method: 'DELETE' })
    confirmingDisconnect.value = false
    showToast(t('Instagram and Messenger disconnected.', 'Instagram y Messenger desconectados.'), 'success')
    emit('changed')
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('Could not disconnect.', 'No se pudo desconectar.'), 'error')
  } finally {
    disconnecting.value = false
  }
}

defineExpose({
  connect,
  askDisconnect: () => (confirmingDisconnect.value = true),
  connecting,
  available: meta.available,
})
</script>

<template>
  <SettingsSidePanel v-if="choices.length" :title="t('Which Instagram account is this clinic’s?', '¿Cuál es la cuenta de Instagram de esta clínica?')" cy="instagram-choices" @close="choices = []">
    <p class="text-[13.5px] leading-snug text-ink-500">{{ t('Meta shared more than one account with QuiroFlow. Nothing is connected until you choose.', 'Meta ha compartido más de una cuenta con QuiroFlow. No se conecta nada hasta que elijas.') }}</p>
    <div class="flex flex-col">
      <button
        v-for="c in choices"
        :key="c.instagramUserId"
        type="button"
        :disabled="connecting"
        :data-instagram-user-id="c.instagramUserId"
        class="flex min-h-[56px] items-center gap-3 border-t border-line-row py-2 text-left last:border-b hover:bg-surface-subtle disabled:opacity-60"
        @click="pick(c.instagramUserId)"
      >
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="text-[14.5px] text-ink-900">{{ c.username ? `@${c.username}` : t('Instagram account', 'Cuenta de Instagram') }}</span>
          <span v-if="c.pageName" class="text-[13px] text-ink-500">{{ t(`Page ${c.pageName}`, `Página ${c.pageName}`) }}</span>
        </span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-faint" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
      </button>
    </div>
  </SettingsSidePanel>

  <UiConfirmDialog
    v-if="confirmingDisconnect"
    tone="danger"
    :title="t('Disconnect Instagram and Messenger?', '¿Desconectar Instagram y Messenger?')"
    :confirm-label="disconnecting ? t('Disconnecting…', 'Desconectando…') : t('Disconnect', 'Desconectar')"
    :cancel-label="t('Cancel', 'Cancelar')"
    :busy="disconnecting"
    @confirm="disconnect"
    @cancel="confirmingDisconnect = false"
  >
    <p class="text-[13.5px] leading-snug text-ink-700">
      {{ t(`New messages to ${props.handle || 'this account'} and its Facebook Page will stop arriving in the Inbox. Conversations already here stay.`, `Los nuevos mensajes a ${props.handle || 'esta cuenta'} y a su página de Facebook dejarán de llegar a la Bandeja. Las conversaciones que ya están aquí se quedan.`) }}
    </p>
  </UiConfirmDialog>
</template>
