<script setup lang="ts">
import type { HelpGo } from './HelpAnswer.vue'

// The web's help panel (canvas option A): beside the page, which stays usable
// at its left, so what it explains is done without closing it. Below lg there
// is no room for both: it covers the page, and going somewhere closes it.
const help = useHelp()
const { view, from, open } = help
const route = useRoute()
const t = useT()

// The question is about the screen beside the panel.
watch(() => route.path, (p) => (from.value = p), { immediate: true })

function go(to: HelpGo) {
  // Not hide(): the guide goes on over the page.
  if (window.matchMedia('(max-width: 1023px)').matches) open.value = false
  if (to.type === 'screen') return navigateTo(to.path)
  return navigateTo({ path: '/calendar', query: { new: '1', at: `${to.date}T${to.time}`, practitioner: to.practitionerId ?? undefined, type: to.typeId, clinic: to.clinicId } })
}
const composer = ref<{ focus: () => void } | null>(null)
function fresh() {
  help.fresh()
  void nextTick(() => composer.value?.focus())
}
function list() {
  view.value = 'list'
  void help.loadList()
}
</script>

<template>
  <aside class="absolute inset-0 z-30 flex flex-col bg-surface lg:static lg:z-auto lg:w-[400px] lg:shrink-0 lg:border-l lg:border-line" :aria-label="t('Help', 'Ayuda')" data-cy="help-panel">
    <header class="flex h-12 shrink-0 items-center gap-0.5 border-b border-line pl-5 pr-2.5">
      <UiIconBtn v-if="view === 'list'" size="sm" class="-ml-2 mr-1" :label="t('Back', 'Atrás')" data-cy="help-back" @click="view = 'chat'"><HelpIcon name="left" /></UiIconBtn>
      <h2 class="min-w-0 flex-1 truncate text-[14.5px] font-medium text-ink-900">{{ view === 'list' ? t('Conversations', 'Conversaciones') : t('Help', 'Ayuda') }}</h2>
      <template v-if="view === 'chat'">
        <UiIconBtn :label="t('Earlier conversations', 'Conversaciones anteriores')" data-cy="help-history" @click="list"><HelpIcon name="clock" /></UiIconBtn>
        <UiIconBtn :label="t('New conversation', 'Nueva conversación')" data-cy="help-new" @click="fresh"><HelpIcon name="pen" /></UiIconBtn>
      </template>
      <UiIconBtn :label="t('Close', 'Cerrar')" data-cy="help-close" @click="help.hide()"><HelpIcon name="close" /></UiIconBtn>
    </header>
    <HelpBody @go="go" />
    <HelpComposer v-if="view === 'chat'" ref="composer" />
  </aside>
</template>
