<script setup lang="ts">
// "Has cambiado a Clínica Norte desde el aviso · Volver a Centro Mar": after
// a notification tap changed login (usePushNotifications), the Inbox says so
// and offers the way back to the login that was in use. Once: closing it, or
// going back, forgets it.
const t = useT()
const store = useAccountStore()
const { switchTo, busy } = useAppSavedLogins()
const from = ref<{ userId: string; name: string } | null>(null)

async function read() {
  let userId: string | null = null
  try {
    userId = sessionStorage.getItem(PUSH_SWITCHED_FROM_KEY)
  } catch {
    // Nothing to offer.
  }
  const { data } = await useSupabaseClient().auth.getSession()
  const login = userId && userId !== data.session?.user.id ? readSavedLogins().find((l) => l.userId === userId) : null
  from.value = login ? { userId: login.userId, name: login.clinic || login.name || login.email } : null
}
onMounted(read)
onActivated(read)

function dismiss() {
  try {
    sessionStorage.removeItem(PUSH_SWITCHED_FROM_KEY)
  } catch {
    // Shown again until the app is closed; harmless.
  }
  from.value = null
}

async function goBack() {
  const userId = from.value?.userId
  dismiss()
  if (userId) await switchTo(userId)
}
</script>

<template>
  <div v-if="from" class="flex shrink-0 items-center gap-2 border-b border-line-row px-4 py-1.5" data-cy="push-switched-bar">
    <p class="min-w-0 flex-1 text-[13px] text-ink-muted">
      {{ t(`Switched to ${store.accountName} from a notification`, `Has cambiado a ${store.accountName} desde el aviso`) }}
      ·
      <button type="button" class="tap-target font-normal text-ink-900 underline-offset-2 active:underline disabled:opacity-60" :disabled="busy" data-cy="push-switched-back" @click="goBack">
        {{ t(`Back to ${from.name}`, `Volver a ${from.name}`) }}
      </button>
    </p>
    <button type="button" class="flex h-9 w-9 shrink-0 items-center justify-center text-ink-muted" :aria-label="t('Close', 'Cerrar')" @click="dismiss">
      <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>
  </div>
</template>
