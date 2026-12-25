<script setup lang="ts">
import { whoAnswersLabel, type InboxAnswering } from '../../utils/inboxWhoAnswers'
import { receptionistQuietText, type ReceptionistQuiet } from '../../composables/useReceptionistQuiet'

// Who answers this conversation, on the second line of its header, and the
// one place to change it. It was a strip of its own under the header, on
// every conversation, whatever it had to say.
const props = defineProps<{
  answering: InboxAnswering
  myName: string | null
  /** The receptionist's reply waits in the message box. */
  draft: boolean
  /** The receptionist is writing nowhere in this clinic: off, or out of replies. */
  quiet: ReceptionistQuiet
}>()
const emit = defineEmits<{ takeOver: []; handBack: [] }>()
const t = useT()
const root = ref<HTMLElement | null>(null)
const open = ref(false)
useDismissOnOutside(root, open)

const person = computed(() => props.answering.state === 'paused' || props.answering.state === 'needs_human')
const label = computed(() => (props.draft ? t('Draft ready', 'Borrador listo') : whoAnswersLabel(props.answering, props.myName, t, !!props.quiet)))
const quietText = computed(() => receptionistQuietText(props.quiet, t))
const mine = computed(() => props.answering.state === 'paused' && props.answering.by === props.myName)
function choose(who: 'ai' | 'me') {
  open.value = false
  if (who === 'ai' && person.value) emit('handBack')
  if (who === 'me' && !mine.value) emit('takeOver')
}
const SPARK = 'M8 2l1.4 4.6L14 8l-4.6 1.4L8 14l-1.4-4.6L2 8l4.6-1.4z'
const PERSON = 'M2.8 13.8c.4-2.6 2.4-4 5.2-4s4.8 1.4 5.2 4M10.7 5.2a2.7 2.7 0 1 1-5.4 0 2.7 2.7 0 0 1 5.4 0z'
const WARN = 'M14.4 8A6.4 6.4 0 1 1 1.6 8a6.4 6.4 0 0 1 12.8 0zM8 4.8v3.6M8 10.9v.1'
const icon = computed(() => (props.draft || !person.value ? SPARK : props.answering.state === 'needs_human' ? WARN : PERSON))
const choice = 'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[12.5px] leading-[17px] text-ink-muted outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle'
</script>

<template>
  <span ref="root" class="flex shrink-0 items-center sm:relative">
    <span class="px-1 max-sm:hidden" aria-hidden="true">·</span>
    <button
      type="button"
      class="-my-1 flex h-[26px] max-sm:-ml-1.5 items-center gap-[5px] rounded-[7px] px-1.5 text-[12.5px] font-medium text-ink-900 outline-none hover:bg-surface-subtle focus-visible:shadow-focus touch:h-11"
      :class="open && 'bg-chip-bg'"
      aria-haspopup="dialog"
      :aria-expanded="open"
      data-test="ai-banner"
      :data-state="answering.state"
      @click="open = !open"
    >
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="icon" /></svg>
      <span data-cy="who-answers">{{ label }}</span>
      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="text-ink-muted" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
    </button>
    <div v-if="open" role="dialog" :aria-label="t('Who answers', 'Quién responde')" class="absolute left-3 right-3 top-[calc(100%+6px)] z-30 sm:left-0 sm:right-auto sm:w-[348px] whitespace-normal rounded-[12px] border border-line bg-surface p-1.5 shadow-popover" data-cy="who-answers-menu">
      <button type="button" :class="choice" :aria-pressed="!person" data-test="hand-back" @click="choose('ai')">
        <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" class="shrink-0 text-ink-700" aria-hidden="true"><path :d="SPARK" /></svg>
        <span class="flex-1"><span class="block text-[14px] font-medium leading-5 text-ink-900">{{ t('The AI receptionist', 'La recepcionista IA') }}</span>{{ t('Answers by itself when they write.', 'Contesta sola cuando el paciente escribe.') }}</span>
        <svg v-if="!person" width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" /></svg>
      </button>
      <button type="button" :class="choice" :aria-pressed="mine" data-test="take-over" @click="choose('me')">
        <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" class="shrink-0 text-ink-700" aria-hidden="true"><path :d="PERSON" /></svg>
        <span class="flex-1"><span class="block text-[14px] font-medium leading-5 text-ink-900">{{ t('Me', 'Yo') }}</span>{{ t('The AI writes nothing here until it is handed back.', 'La IA no escribe aquí hasta que se la devuelvas.') }}</span>
        <svg v-if="mine" width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" /></svg>
      </button>
      <p v-if="quietText" class="mt-1 border-t border-line-row px-3 pb-1.5 pt-2.5 text-[12px] leading-[17px] text-ink-700" data-test="ai-quiet" :data-why="quiet">
        {{ quietText }}
        <UiBtn variant="link" tone="ink" inline to="/growth/receptionist">{{ t('Receptionist settings', 'Ajustes de la recepcionista') }}</UiBtn>
      </p>
      <p v-else class="mt-1 border-t border-line-row px-3 pb-1.5 pt-2.5 text-[12px] leading-[17px] text-ink-muted">{{ t('If you write, it becomes yours. Nothing to press.', 'Si escribes tú, pasa a ti sin tocar nada.') }}</p>
    </div>
  </span>
</template>
