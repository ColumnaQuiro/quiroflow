<script setup lang="ts">
import { helpScreenOf } from '../../utils/helpScreens'

// What is about to go to the QuiroFlow team, shown before it goes: the
// message, which can be changed, and what travels with it.
defineProps<{ app?: boolean; intro?: boolean }>()
const help = useHelp()
const { draft, chat, from, busy } = help
const store = useAccountStore()
const t = useT()

const editing = ref(false)
const box = ref<{ focus: () => void } | null>(null)
// Asked for with nothing written yet: straight to writing it.
watch(() => draft.value, (d, before) => { if (d && !before) editing.value = !d.message }, { immediate: true })

const along = computed(() => {
  // The app's stand-in for the store has no list of clinics.
  const clinic = (store as { currentClinic?: { name: string } | null }).currentClinic?.name || store.accountName || t('your clinic', 'tu clínica')
  const screen = helpScreenOf(from.value)
  const where = screen ? t(screen.name[0], screen.name[1]) : ''
  const talked = chat.value.messages.length > 0
  if (where && talked) return t(`${clinic}, the ${where} screen and this conversation`, `${clinic}, pantalla ${where} y esta conversación`)
  if (where) return t(`${clinic} and the ${where} screen`, `${clinic} y la pantalla ${where}`)
  return talked ? t(`${clinic} and this conversation`, `${clinic} y esta conversación`) : clinic
})
async function edit() {
  editing.value = true
  await nextTick()
  box.value?.focus()
}
async function send() {
  const d = draft.value
  if (!d?.message.trim()) return
  if (await help.sendToTeam(d.message.trim(), d.image)) editing.value = false
}
</script>

<template>
  <div v-if="draft" class="space-y-[18px]" data-cy="help-team-draft">
    <p v-if="intro" class="leading-[1.55] text-ink-900" :class="app ? 'text-[16px]' : 'text-[14px]'">{{ t('This needs a person to look at it. I’ll pass it to the QuiroFlow team with what you have told me:', 'Esto tiene que mirarlo una persona. Se lo paso al equipo de QuiroFlow con lo que ya me has contado:') }}</p>
    <div class="rounded-card border border-line p-4" :class="app ? 'text-[16px]' : 'text-[14px]'">
      <label class="block text-[13px] text-ink-muted" for="help-team-message">{{ t('Your message', 'Tu mensaje') }}</label>
      <UiTextarea v-if="editing" id="help-team-message" ref="box" v-model="draft.message" rows="4" maxlength="5000" class="mt-1.5 w-full" :placeholder="t('Tell us what is happening', 'Cuéntanos qué pasa')" data-cy="help-team-message" />
      <p v-else class="mt-1 whitespace-pre-line leading-[1.5] text-ink-900 [overflow-wrap:anywhere]">{{ draft.message }}</p>
      <img v-if="draft.image" :src="draft.image.url" alt="" class="mt-2 max-h-32 rounded-ctl border border-line">
      <p class="mt-3 border-t border-line-row pt-3 text-[13px] text-ink-muted">{{ t('We also send', 'También enviamos') }}</p>
      <p class="mt-1 leading-[1.5] text-ink-900">{{ along }}</p>
      <div class="mt-3.5 flex items-center gap-[18px]">
        <UiBtn variant="primary" :size="app ? 'lg' : 'md'" :loading="busy === 'sending'" :disabled="!draft.message.trim()" data-cy="help-team-send" @click="send">{{ t('Send', 'Enviar') }}</UiBtn>
        <UiBtn v-if="!editing" variant="ghost" :size="app ? 'lg' : 'md'" class="-ml-3" :disabled="busy === 'sending'" data-cy="help-team-edit" @click="edit">{{ t('Change', 'Cambiar') }}</UiBtn>
        <UiBtn v-else variant="ghost" :size="app ? 'lg' : 'md'" class="-ml-3" :disabled="busy === 'sending'" @click="draft = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      </div>
    </div>
  </div>
</template>
