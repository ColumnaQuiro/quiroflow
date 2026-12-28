<script setup lang="ts">
import type { HelpGo } from '../../components/help/HelpAnswer.vue'

// "Ayuda": what the web shows in its side panel, as a screen of its own
// behind the speech bubble on My Day and the agenda's menu (components/help,
// shared). `from` is the screen it was opened on.
definePageMeta({ layout: 'practitioner' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

const t = useT()
const router = useRouter()
const route = useRoute()
const { context } = usePractitionerContext()
const { keyboardHeight } = useKeyboardInset()
const help = useHelp()
const { view, from, chat, forTeam, draft } = help

if (typeof route.query.from === 'string') from.value = route.query.from
// Once the person is known: on a cold start the screen is up before their
// team record is.
watch(() => context.value?.teamMemberId, (id) => { if (id) void help.show() }, { immediate: true })
onBeforeUnmount(() => help.hide())

// Back goes up one level before it leaves: the list, or a conversation.
const inside = computed(() => view.value === 'list' || chat.value.messages.length > 0 || forTeam.value || !!draft.value)
function back() {
  if (view.value === 'list') view.value = 'chat'
  else if (inside.value) help.fresh()
  else router.back()
}
function list() {
  view.value = 'list'
  void help.loadList()
}
function go(to: HelpGo) {
  if (to.type === 'screen') return navigateTo(to.path)
  return navigateTo({ path: '/calendar', query: { new: '1', at: `${to.date}T${to.time}`, practitioner: to.practitionerId ?? undefined, type: to.typeId, clinic: to.clinicId } })
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-surface" :style="{ paddingBottom: `${keyboardHeight}px` }" data-cy="help-screen">
    <AppPageHeader :title="view === 'list' ? t('Conversations', 'Conversaciones') : t('Help', 'Ayuda')" back @back="back">
      <UiIconBtn v-if="view === 'chat'" size="lg" :label="t('Earlier conversations', 'Conversaciones anteriores')" data-cy="help-history" @click="list"><HelpIcon name="clock" :size="21" /></UiIconBtn>
    </AppPageHeader>
    <div class="mx-auto flex min-h-0 w-full max-w-[760px] flex-1 flex-col">
      <HelpBody app @go="go" />
      <HelpComposer v-if="view === 'chat'" app />
    </div>
  </div>
</template>
