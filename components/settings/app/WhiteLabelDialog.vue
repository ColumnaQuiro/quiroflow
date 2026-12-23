<script setup lang="ts">
// «Pedir tu propia app» (canvas «Ajustes 7», board PedirApp, made simpler at
// the owner's request: one sentence, one box to tick). Nothing is charged
// here: the request is recorded on the account and QuiroFlow is emailed with
// who asked (/api/account/white-label-request), and somebody writes back to
// set it up.
const emit = defineEmits<{ close: []; requested: [] }>()
const authedFetch = useAuthedFetch()
const t = useT()
const { showToast } = useToast()

const accepted = ref(false)
const busy = ref(false)
async function send() {
  if (!accepted.value || busy.value) return
  busy.value = true
  try {
    await authedFetch('/api/account/white-label-request', { method: 'POST', body: { accepted: true } })
    showToast(t('Request sent. We will write to you in a few days.', 'Solicitud enviada. Te escribimos en unos días.'))
    emit('requested')
  } catch (err: unknown) {
    const message = (err as { data?: { statusMessage?: string } })?.data?.statusMessage
    showToast(message ?? t('It could not be sent.', 'No se ha podido enviar.'), 'error')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiModal :title="t('Ask for your own app', 'Pedir tu propia app')" :busy="busy" @close="emit('close')">
    <div class="flex flex-col gap-4" data-cy="app-white-label-dialog">
      <p class="text-[14.5px] leading-snug text-ink-700">{{ t('We will write to you in a few days to get it going.', 'Te escribimos en unos días para ponerla en marcha.') }}</p>
      <label class="flex gap-3 text-[14px] leading-snug text-ink-900">
        <input v-model="accepted" type="checkbox" class="mt-0.5 h-4 w-4 shrink-0 accent-ink-900" data-cy="app-white-label-accept" />
        <span>{{ t('I understand that I have to create my own Apple developer account (€99 a year) and Google Play one ($25, once). They are mine and QuiroFlow does not control them: the app can be published once they exist.', 'Entiendo que tengo que crear mi propia cuenta de desarrollador de Apple (99 € al año) y de Google Play (25 $, una vez). Son mías y QuiroFlow no las controla: podrá publicar la app cuando estén creadas.') }}</span>
      </label>
    </div>
    <template #footer>
      <p class="mr-auto min-w-[200px] flex-1 text-[13px] leading-snug text-ink-500">{{ t('€40 a month from when the app is published.', '40 € al mes desde que la app sale publicada.') }}</p>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :disabled="!accepted" :loading="busy" data-cy="app-white-label-send" @click="send">{{ busy ? t('Sending…', 'Enviando…') : t('Ask for my app', 'Pedir mi app') }}</UiBtn>
    </template>
  </UiModal>
</template>
