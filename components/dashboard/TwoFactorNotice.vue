<script setup lang="ts">
// The strip that asks an owner to put a code on top of their password. An
// owner's login opens every patient of the clinic, and in December 2026 one
// person in fifty-five had two-factor on.
//
// Only for the owner of a clinic past its trial: a new one meets the same step
// in Puesta en marcha (useSetupChecklist). "Not now" keeps it away for thirty
// days in this browser; turning two-factor on, for good.
const store = useAccountStore()
const t = useT()
const { isEnabled } = useTwoFactor()

const QUIET_MS = 30 * 24 * 60 * 60 * 1000
const show = ref(false)

const applies = computed(() => store.loaded && store.isOwner && !!store.accountId && store.subscriptionStatus !== 'trialing' && !store.isReadOnly)
const key = () => `two-factor-notice:${store.accountId}`

// localStorage can throw (private windows): the strip then shows again.
function putOffRecently() {
  try {
    return Date.now() - Number(localStorage.getItem(key()) ?? 0) < QUIET_MS
  } catch {
    return false
  }
}
function notNow() {
  show.value = false
  try {
    localStorage.setItem(key(), String(Date.now()))
  } catch {
    // ignore
  }
}

onMounted(() => {
  watch(
    applies,
    async (yes) => {
      // Unknown counts as on: better silent than wrong.
      show.value = yes && !putOffRecently() && !(await isEnabled().catch(() => true))
    },
    { immediate: true },
  )
})
</script>

<template>
  <div v-if="show" class="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-line-divider px-4 py-[11px] sm:px-10" data-cy="two-factor-notice">
    <p class="min-w-0 flex-1 basis-[260px] text-[14px] text-ink-900">
      {{ t("Protect your patients' data: ask for a code from your phone as well as your password.", 'Protege los datos de tus pacientes: pide un código de tu móvil además de la contraseña.') }}
    </p>
    <NuxtLink
      to="/account?tab=security"
      class="shrink-0 whitespace-nowrap text-[14px] text-ink-900 underline decoration-line-controlHover underline-offset-[3px] hover:decoration-ink-900"
      data-cy="two-factor-notice-on"
    >
      {{ t('Turn it on', 'Activar') }}
    </NuxtLink>
    <button type="button" class="shrink-0 whitespace-nowrap text-[14px] text-ink-muted hover:text-ink-900" data-cy="two-factor-notice-later" @click="notNow">
      {{ t('Not now', 'Ahora no') }}
    </button>
  </div>
</template>
