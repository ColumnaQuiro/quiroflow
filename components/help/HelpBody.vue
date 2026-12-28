<script setup lang="ts">
import type { HelpMessage } from '../../utils/helpAnswer'
import type { HelpGo } from './HelpAnswer.vue'

// What is under the panel's bar: the start, a conversation, or the list of
// them. Shared by the web's side panel and the app's screen.
defineProps<{ app?: boolean }>()
const emit = defineEmits<{ go: [HelpGo] }>()
const help = useHelp()
const { view, chat, busy, loading, draft, forTeam } = help
const { preference: lang } = useLang()
const t = useT()

const atHome = computed(() => !chat.value.messages.length && !loading.value && !forTeam.value && !draft.value)

/** The first message to the team repeats the question when it was passed on as it was. */
const shown = computed(() => {
  const at = chat.value.handedOverAt
  const all = chat.value.messages
  if (!at) return all
  const first = all.findIndex((m) => m.from === 'me' && m.at >= at)
  const asked = all.slice(0, Math.max(first, 0)).some((m) => m.from === 'me' && m.body === all[first]?.body)
  return first >= 0 && asked && !all[first]!.imageUrl ? all.filter((_, i) => i !== first) : all
})
const dividerAt = computed(() => {
  const at = chat.value.handedOverAt
  if (!at) return -1
  const i = shown.value.findIndex((m) => m.at >= at)
  return i < 0 ? shown.value.length : i
})
const waitingForTeam = computed(() => !!chat.value.threadId && !chat.value.messages.some((m) => m.from === 'team') && !!chat.value.handedOverAt)
const author = (m: HelpMessage) => (m.from === 'colleague' ? (m.author ?? t('A colleague', 'Un compañero')) : m.author ? t(`${m.author}, QuiroFlow team`, `${m.author}, equipo de QuiroFlow`) : t('QuiroFlow team', 'Equipo de QuiroFlow'))
const when = (m: HelpMessage) => (helpDaysAgo(m.at) <= 0 ? helpClock(m.at, lang.value) : `${helpDay(m.at, lang.value)}, ${helpClock(m.at, lang.value)}`)
const lastId = computed(() => chat.value.messages.at(-1)?.id)

// The question goes to the top, with its answer under it; a thread with
// people, a draft and what is being opened go to the end.
const scroller = ref<HTMLElement | null>(null)
watch(
  () => [chat.value.messages.length, !!draft.value, view.value, loading.value] as const,
  async ([, drafting], before) => {
    await nextTick()
    const el = scroller.value
    if (!el) return
    if (view.value === 'list' || atHome.value) return void (el.scrollTop = 0)
    const mine = [...el.querySelectorAll<HTMLElement>('[data-mine]')].at(-1)
    if (drafting || chat.value.threadId || !mine) el.scrollTop = el.scrollHeight
    else if (before) el.scrollTop = mine.offsetTop - 20
  },
  { flush: 'post' },
)
</script>

<template>
  <div ref="scroller" class="relative min-h-0 flex-1 overflow-y-auto p-5" data-cy="help-body">
    <HelpConversations v-if="view === 'list'" :app="app" />
    <HelpHome v-else-if="atHome" :app="app" />
    <div v-else class="flex flex-col gap-[18px]" :class="app ? 'text-[16px]' : 'text-[14px]'" aria-live="polite">
      <div v-if="loading" class="space-y-3" aria-busy="true"><UiSkeleton class="ml-auto h-10 w-2/3 rounded-[14px]" /><UiSkeleton class="h-24 rounded-ctl" /></div>
      <p v-if="forTeam && !draft && !chat.messages.length" class="leading-[1.55] text-ink-900">{{ t('Tell me what is happening and I’ll pass it to the QuiroFlow team.', 'Cuéntame qué pasa y se lo paso al equipo de QuiroFlow.') }}</p>
      <template v-for="(m, i) in shown" :key="m.id">
        <p v-if="i === dividerAt" class="flex items-center gap-3 text-[13px] text-ink-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line" data-cy="help-passed">{{ t('Passed to the QuiroFlow team', 'Pasado al equipo de QuiroFlow') }}</p>
        <div v-if="m.from === 'me'" class="ml-auto max-w-[86%] rounded-[14px] bg-chip-bg px-3.5 py-2.5 leading-[1.5] text-ink-900" data-mine data-cy="help-question">
          <img v-if="m.imageUrl" :src="m.imageUrl" :alt="t('Attached screenshot', 'Captura adjunta')" class="mb-2 max-h-48 max-w-full rounded-ctl border border-line">
          <span class="whitespace-pre-line [overflow-wrap:anywhere]">{{ m.body }}</span>
        </div>
        <!-- Passing it on: the card below says it instead of the answer. -->
        <template v-else-if="m.from === 'assistant' && m.id === lastId && draft && m.payload?.outcome === 'person'" />
        <HelpAnswer v-else-if="m.from === 'assistant'" :message="m" :app="app" :last="m.id === lastId" @go="(to) => emit('go', to)" />
        <div v-else data-cy="help-team-message">
          <p class="mb-1 text-[13px] text-ink-muted">{{ author(m) }} · {{ when(m) }}</p>
          <p class="whitespace-pre-line leading-[1.55] text-ink-900 [overflow-wrap:anywhere]">{{ m.body }}</p>
        </div>
      </template>
      <p v-if="dividerAt === shown.length" class="flex items-center gap-3 text-[13px] text-ink-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line" data-cy="help-passed">{{ t('Passed to the QuiroFlow team', 'Pasado al equipo de QuiroFlow') }}</p>
      <p v-if="waitingForTeam" class="leading-[1.55] text-ink-900" data-cy="help-sent">{{ t('Sent to the QuiroFlow team. The answer arrives right here, and you will see a dot on the help button.', 'Enviado al equipo de QuiroFlow. La respuesta llega aquí mismo, y verás un punto en el botón de ayuda.') }}</p>
      <p v-if="busy === 'asking'" class="text-ink-muted" role="status" data-cy="help-thinking">{{ t('Looking it up…', 'Buscándolo…') }}</p>
      <HelpTeamCard v-if="draft" :app="app" :intro="!!draft.message" />
    </div>
  </div>
</template>
