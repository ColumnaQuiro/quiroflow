<script setup lang="ts">
import { helpScreenOf, helpSuggestions } from '../../utils/helpScreens'

// Before anything is asked: what is done on the screen behind the panel, the
// last question, and a person.
const props = defineProps<{ app?: boolean }>()
const help = useHelp()
const { own, from } = help
const { preference: lang } = useLang()
const t = useT()

const suggested = computed(() => helpSuggestions(from.value, !!props.app))
const heading = computed(() => {
  const screen = helpScreenOf(from.value)
  if (!screen || !suggested.value.here) return t('To get started', 'Para empezar')
  const name = props.app && screen.path === '/calendar' ? t('Calendar', 'Agenda') : t(screen.name[0], screen.name[1])
  return t(`In ${name}`, `En ${name}`)
})
const last = computed(() => own.value?.[0] ?? null)
const label = 'mt-[26px] mb-1 text-[13px] text-ink-muted'
</script>

<template>
  <div>
    <h2 class="mt-2 font-semibold tracking-[-0.01em] text-ink-900" :class="app ? 'text-[24px]' : 'text-[20px]'">{{ t('How can I help?', '¿En qué te ayudo?') }}</h2>
    <h3 :class="label">{{ heading }}</h3>
    <div>
      <HelpRow v-for="s in suggested.items" :key="s[0]" :app="app" :label="t(s[0], s[1])" data-cy="help-suggestion" @click="help.ask(t(s[0], s[1]))" />
    </div>
    <template v-if="last">
      <h3 :class="label">{{ t('Your last question', 'Lo último que preguntaste') }}</h3>
      <HelpRow class="border-b-0" :app="app" :label="last.title" :unread="last.unread" :meta="helpWhen(last.at, t, lang)" data-cy="help-last" @click="help.openConversation(last)" />
    </template>
    <h3 :class="label">{{ t('Rather have somebody look at it?', '¿Prefieres que te lo mire alguien?') }}</h3>
    <HelpRow :app="app" :label="t('Talk to the QuiroFlow team', 'Hablar con el equipo de QuiroFlow')" data-cy="help-talk" @click="help.talkToTeam()" />
  </div>
</template>
