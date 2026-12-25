<script setup lang="ts">
import { mentionParts, type InboxNote } from '../../utils/inboxNotes'

// An internal note among the messages: amber, on our side, and named as what
// it is. Held down, it offers Copy and Delete, like any message.
const props = defineProps<{ note: InboxNote; team: { id: string; full_name: string }[] }>()
const t = useT()
// No author: written by the AI receptionist when it hands a conversation to a
// person. An author no longer on the team is still a colleague.
const author = computed(() =>
  props.note.author_id
    ? props.team.find((m) => m.id === props.note.author_id)?.full_name ?? t('A colleague', 'Un compañero')
    : t('Receptionist', 'Recepcionista'),
)
const parts = computed(() => mentionParts(props.note.body, props.team.map((m) => m.full_name)))
const time = computed(() => new Date(props.note.created_at).toLocaleTimeString(regionalLocale(t('en-GB', 'es-ES')), { ...clockHourOptions(), minute: '2-digit' }))
</script>

<template>
  <div class="min-w-0 rounded-[14px] border border-warning-border bg-warning-bg px-[11px] py-[7px] text-[14.5px] leading-5 text-ink-900 [overflow-wrap:anywhere]" data-cy="thread-note">
    <p class="text-[12px] leading-[17px] text-warning-text">{{ t('Internal note', 'Nota interna') }} · {{ author }}</p>
    <span class="whitespace-pre-wrap" data-cy="thread-note-body"><template v-for="(p, i) in parts" :key="i"><span v-if="p.mention" class="font-medium">{{ p.text }}</span><template v-else>{{ p.text }}</template></template></span>
    <span class="ml-2 inline-flex translate-y-[2px] whitespace-nowrap text-[11px] leading-4 text-ink-500">{{ time }}</span>
  </div>
</template>
