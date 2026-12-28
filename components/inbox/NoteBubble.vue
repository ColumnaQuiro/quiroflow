<script setup lang="ts">
import { mentionParts, type InboxNote } from '../../utils/inboxNotes'

// An internal note in the thread: amber, on our side, "Nota interna · Ana ·
// 10:42", with its @mentions picked out. Never sent to the patient -- the
// colour and the first line say so, since it sits among the messages that
// were. Copying it, and deleting your own, are in its ···.
const props = defineProps<{ note: InboxNote; team: { id: string; full_name: string }[]; mine: boolean }>()
const emit = defineEmits<{ delete: [] }>()
const t = useT()
// No author: written by the AI receptionist when it hands a conversation to a
// person (server/utils/receptionistSend.ts), or what a clinic had already
// asked the help assistant (server/utils/supportThreads.ts). An author no
// longer on the team is still a colleague.
const author = computed(() =>
  props.note.author_id
    ? props.team.find((m) => m.id === props.note.author_id)?.full_name ?? t('A colleague', 'Un compañero')
    : props.note.conversation_key.startsWith('support:') ? t('Help assistant', 'Asistente de ayuda') : t('AI receptionist', 'Recepcionista IA'),
)
const parts = computed(() => mentionParts(props.note.body, props.team.map((m) => m.full_name)))
const time = computed(() => new Date(props.note.created_at).toLocaleTimeString(regionalLocale(t('en-GB', 'es-ES')), { ...clockHourOptions(), minute: '2-digit' }))
</script>

<template>
  <InboxMessageRow :id="`note:${note.id}`" side="right" tone="note" cy="thread-note" :words="note.body" :deletable="mine" @remove="emit('delete')">
    <template #by>
      <p class="mb-0.5 text-[11.5px] text-warning-text">{{ t('Internal note', 'Nota interna') }} · {{ author }} · {{ time }}</p>
    </template>
    <p class="whitespace-pre-wrap" data-cy="thread-note-body"><template v-for="(p, i) in parts" :key="i"><span v-if="p.mention" class="font-medium">{{ p.text }}</span><template v-else>{{ p.text }}</template></template></p>
  </InboxMessageRow>
</template>
