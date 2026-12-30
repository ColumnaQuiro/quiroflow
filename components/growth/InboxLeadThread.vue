<script setup lang="ts">
import type { LeadThread, LeadThreadMessage } from '~/composables/useGrowthLeadThread'
import { latestHandoverReason } from '~/utils/inboxAiState'
import type { InboxOutgoingFile, QuotableMessage } from '~/utils/inboxMessageActions'
import { notesBetween, type InboxNote } from '~/utils/inboxNotes'
import { reactableMessage, reactionEmoji } from '~/utils/whatsappInbound'
import type { ReceptionistQuiet } from '~/composables/useReceptionistQuiet'

// A lead's conversation, drawn with the pieces a patient's is (InboxMessageRow,
// InboxComposer, InboxWhoAnswers, InboxFileStage), so the two cannot drift
// apart again. What is written and not sent, the draft waiting in the box and
// the notes are the Inbox's, keyed lead:<id>, as a patient's are.
const props = defineProps<{
  thread: LeadThread
  conversation: string
  /** Their Instagram photo, when there is one. */
  photoPath?: string | null
  sending: boolean
  drafting: boolean
  notes: InboxNote[]
  team: { id: string; full_name: string }[]
  myId: string | null
  myName: string | null
  noteSaving: boolean
  noteError?: string
  /** The receptionist is off or at its monthly limit. */
  quiet?: ReceptionistQuiet
  hasReceptionist: boolean
  draftState: 'placed' | 'offered' | null
  /** Taken over by writing in it: after which message, and when. */
  tookOver?: { after: string; at: string } | null
  accountId: string
  canPay: boolean
}>()
const noteMode = defineModel<boolean>('noteMode', { default: false })
const text = defineModel<string>('text', { default: '' })
const emit = defineEmits<{
  saveNote: [body: string, mentions: string[]]
  deleteNote: [id: string]
  back: []
  takeOver: []
  handBack: []
  markHandled: []
  send: [quoted: QuotableMessage | null]
  sendMedia: [media: InboxOutgoingFile, quoted: QuotableMessage | null]
  retry: [messageId: string]
  remove: [messageId: string]
  sendTemplate: []
  draftReply: []
  useDraft: []
  discardDraft: []
  react: [messageId: string, emoji: string]
  openImage: [url: string]
}>()

const t = useT()
const { showToast } = useToast()
const scroller = ref<HTMLElement | null>(null)
useStayAtBottom(scroller)
const composer = ref<{ focus: () => void } | null>(null)
const stage = ref<{ take: (file: File) => void } | null>(null)
defineExpose({ focus: () => composer.value?.focus() })

const firstName = computed(() => props.thread.name.split(' ')[0] ?? '')
const channelBlocked = computed(() => props.thread.aiState === 'blocked')
const canReply = computed(() => props.thread.canReplyFreeText && !channelBlocked.value)
// Files and voice notes are WhatsApp only (see InboxComposer).
const isWhatsApp = computed(() => inboxChannelTakesFiles(props.thread.channel))
const platformName = computed(() => (props.thread.channel === 'messenger' ? 'Messenger' : props.thread.channel === 'instagram' ? 'Instagram' : 'WhatsApp'))
const canDraft = computed(() => props.thread.receptionistEnabled && canReply.value && !props.thread.draft)

// Who answers, in the header. Nothing to say where the channel is down, or in
// a clinic whose receptionist has never touched this lead.
const answering = computed(() => {
  const state = props.thread.aiState
  if (state === 'blocked' || (state === 'none' && !props.hasReceptionist)) return null
  return { state, by: props.thread.takenOverBy }
})
const handover = computed(() => (props.thread.aiState === 'needs_human' ? latestHandoverReason(props.notes) ?? t('The receptionist handed this to a person', 'La recepcionista ha pasado esta conversación a una persona') : null))

// Reactions and quotes are WhatsApp's own, inside the window, like a reply.
const reactable = (m: LeadThreadMessage) =>
  props.thread.channel === 'whatsapp' && canReply.value && !isDryRun(m.status) &&
  reactableMessage({ channel: m.channel, status: m.status, body_preview: m.text, media_type: m.mediaType, created_at: m.at, pending: m.id.startsWith('pending:') })
const FILE_WORDS: Record<string, [string, string]> = { image: ['Photo', 'Foto'], sticker: ['Sticker', 'Sticker'], video: ['Video', 'Vídeo'], audio: ['Voice note', 'Nota de voz'], document: ['Document', 'Documento'] }
const { quoted, quote, quoteOf, goToQuoted, lit } = useInboxQuoting({
  key: () => props.conversation,
  scroller,
  messages: () => props.thread.messages.map((m) => {
    const file = FILE_WORDS[m.mediaType ?? '']
    return {
      id: m.id, wamid: m.wamid, replyTo: m.replyTo, theirs: m.from === 'lead',
      author: m.from === 'lead' ? firstName.value : m.sentByAi ? t('Receptionist', 'Recepcionista') : t('The clinic', 'La clínica'),
      text: m.text || (file ? t(file[0], file[1]) : m.templateName ?? ''),
    }
  }),
})

function time(at: string) {
  return new Date(at).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' })
}

/**
 * A dry-run rule records what it WOULD have sent instead of sending it.
 *
 * That row is an outbound whatsapp_message like any other, so without this it
 * renders as a message the clinic sent. A message nobody received, shown as
 * one that was, is the worst thing this screen could say: it is the screen
 * someone reads to decide whether the automation is working.
 */
const isDryRun = (status: string) => status === 'would_send'

// Each note sits after the message it was written after, as on a patient thread.
const notesBefore = (i: number) => notesBetween(props.notes, i === 0 ? null : props.thread.messages[i - 1]!.at, props.thread.messages[i]!.at)
const notesAfterLast = computed(() => notesBetween(props.notes, props.thread.messages.at(-1)?.at ?? null, null))
watch(() => props.notes.length, (now, before) => {
  if (now > before && nearBottom()) toBottom()
})

function submit() {
  if (!text.value.trim() || props.sending) return
  emit('send', quoted.value)
  quoted.value = null
}
function sendFile(file: InboxOutgoingFile) {
  emit('sendMedia', file, quoted.value)
  quoted.value = null
}

// Opens at the newest message and stays there as messages arrive -- unless
// somebody has scrolled up to read, who is left where they are. Their own
// reply always brings them down to it.
function nearBottom() {
  const el = scroller.value
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80
}
function toBottom() {
  nextTick(() => requestAnimationFrame(() => {
    if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
  }))
}
onMounted(toBottom)
watch(
  () => props.thread.messages.length,
  (now, before) => {
    if (now <= before) return
    if (nearBottom() || props.thread.messages[now - 1]?.from === 'clinic') toBottom()
  },
)
</script>

<template>
  <!-- min-h-0 here and on the message list: since the Inbox put the
  "Assigned to" bar above this (PR 448) it is a flex child of a column, and a
  flex child's minimum height is its content -- so a long thread grew past
  the screen and pushed the composer out of sight instead of scrolling. -->
  <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-surface" data-test="lead-thread">
    <div class="relative flex min-h-16 shrink-0 flex-wrap items-center gap-1 border-b border-line bg-surface px-3 py-2.5 sm:pl-6 sm:pr-4">
      <UiIconBtn icon="chevron-left" size="md" class="md:hidden" :label="t('Back to conversations', 'Volver a conversaciones')" @click="emit('back')" />
      <PatientsAvatar v-if="photoPath" class="mr-2" :photo-path="photoPath" :initials="nameInitials(thread.name)" :size="36" tone="muted" />
      <!-- min-w on a phone so the actions after it (convert, assign) wrap
      onto a second row, as on a patient thread, instead of squeezing the
      name to its first letter. -->
      <div class="min-w-[11rem] flex-1 md:min-w-0">
        <p class="truncate text-[15px] font-semibold text-ink-900 pii">{{ thread.name }}</p>
        <div class="flex min-w-0 items-center text-[12.5px] text-ink-muted">
          <p class="truncate" :class="answering && 'max-sm:hidden'">
            {{ t('Lead', 'Contacto') }}<template v-if="thread.phone"> · <span class="pii">{{ thread.phone }}</span></template>
            <template v-if="thread.source"> · {{ thread.source }}</template>
          </p>
          <InboxWhoAnswers v-if="answering" :key="conversation" :answering="answering" :my-name="myName" :draft="!!draftState" :quiet="quiet ?? null" @take-over="emit('takeOver')" @hand-back="emit('handBack')" />
        </div>
      </div>
      <!-- The Inbox puts who it is assigned to here, as on a patient thread. -->
      <slot name="actions" />
    </div>

    <InboxFileStage ref="stage" :conversation="conversation" :name="firstName" :enabled="isWhatsApp && canReply && !noteMode" @send="sendFile" @error="(message) => showToast(message, 'error')">
      <div ref="scroller" class="min-h-24 flex-1 space-y-3 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6" data-test="lead-messages">
        <p v-if="!thread.messages.length" class="py-8 text-center text-[12px] text-ink-muted">
          {{ t('No messages yet.', 'Aún no hay mensajes.') }}
        </p>

        <template v-for="(message, i) in thread.messages" :key="message.id">
          <InboxTookOverLine v-if="i > 0 && tookOver && thread.messages[i - 1]!.id === tookOver.after" :at="tookOver.at" />
          <InboxNoteBubble v-for="n in notesBefore(i)" :key="n.id" :note="n" :team="team" :mine="n.author_id === myId" @delete="emit('deleteNote', n.id)" />
          <!-- A reaction stored as its own line (before reactions went on the
          message, or to one QuiroFlow does not have): small, not a bubble. -->
          <p v-if="reactionEmoji(message.text) && !message.mediaType" class="flex justify-center text-[12px] text-ink-muted" data-cy="lead-reaction-line">
            {{ t(`Reacted with ${reactionEmoji(message.text)} · ${time(message.at)}`, `Ha reaccionado con ${reactionEmoji(message.text)} · ${time(message.at)}`) }}
          </p>
          <InboxMessageRow
            v-else
            :id="message.id"
            :side="message.from === 'lead' ? 'left' : 'right'"
            :tone="isDryRun(message.status) ? 'test' : undefined"
            :words="message.text"
            :quote="quoteOf(message.replyTo)"
            :current="message.clinicReaction"
            :can-react="reactable(message)"
            :can-reply="reactable(message) && !!message.wamid"
            :failed="message.status === 'failed'"
            :retryable="message.status === 'failed' && !!message.retryable"
            :lit="lit === message.id"
            :close="i > 0 && thread.messages[i - 1]!.from === message.from && !notesBefore(i).length"
            :reacted="!!(message.reaction || message.clinicReaction)"
            :data-test="isDryRun(message.status) ? 'dry-run-message' : undefined"
            @react="emit('react', message.id, $event)"
            @reply="noteMode = false; quote(message.id)"
            @note="noteMode = true"
            @retry="emit('retry', message.id)"
            @remove="emit('remove', message.id)"
            @jump="goToQuoted(message.replyTo)"
          >
            <!-- The receptionist answered on its own: said, for the team. -->
            <template v-if="message.sentByAi" #by>
              <p class="mb-0.5 text-[11.5px] opacity-75" data-test="lead-message-ai">{{ t('Receptionist', 'Recepcionista') }}</p>
            </template>
            <InboxMessageBody
              :side="message.from === 'lead' ? 'left' : 'right'"
              :media-type="message.mediaType"
              :media-url="message.mediaUrl"
              :filename="message.mediaFilename"
              :uploading="message.status === 'pending'"
              :words="message.text || (message.templateName ? `${t('Template', 'Plantilla')} «${message.templateName}»` : '')"
              :template="!message.text && !!message.templateName"
              :time="message.templateName && message.text ? `${time(message.at)} · ${message.templateName}` : time(message.at)"
              :status="message.from === 'clinic' ? message.status : null"
              :test-run="isDryRun(message.status)"
              media-test="lead-media"
              @open-image="emit('openImage', $event)"
            />
            <InboxReactionBadge :contact="message.reaction" :clinic="message.clinicReaction" :side="message.from === 'lead' ? 'left' : 'right'" />
          </InboxMessageRow>
        </template>
        <InboxNoteBubble v-for="n in notesAfterLast" :key="n.id" :note="n" :team="team" :mine="n.author_id === myId" @delete="emit('deleteNote', n.id)" />
      </div>

      <!-- Open while the AI answers too: writing is what takes it over. -->
      <div class="shrink-0 bg-surface px-3 pb-4 pt-1 sm:px-6" :data-test="canReply || noteMode ? 'lead-composer' : undefined">
        <InboxComposer
          ref="composer"
          v-model="text"
          :conversation="conversation"
          :sending="sending"
          :can-write="canReply"
          :media="isWhatsApp"
          :channel="thread.channel"
          :account-id="accountId"
          :patient-id="thread.patientId"
          :can-pay="canPay"
          :can-draft="canDraft"
          :drafting="drafting"
          :quote="quoted"
          :draft-state="draftState"
          :draft-text="thread.draft"
          :handover="handover"
          :note-mode="noteMode"
          :team="team"
          :my-id="myId"
          :note-saving="noteSaving"
          :note-error="noteError"
          @send="submit"
          @file="(file) => stage?.take(file)"
          @voice="sendFile"
          @error="(message) => showToast(message, 'error')"
          @draft="emit('draftReply')"
          @use-draft="emit('useDraft')"
          @discard-draft="emit('discardDraft')"
          @unquote="quoted = null"
          @handled="emit('markHandled')"
          @save-note="(body, mentions) => emit('saveNote', body, mentions)"
          @cancel-note="noteMode = false"
        >
          <template #closed>
            <p v-if="channelBlocked" class="text-[12.5px] text-ink-900" data-test="lead-blocked">
              {{ t('Nothing can be sent until the number is reconnected.', 'No se puede enviar nada hasta reconectar el número.') }}
              <UiBtn variant="link" tone="ink" inline to="/settings/integrations">{{ t('Reconnect number', 'Reconectar número') }}</UiBtn>
            </p>
            <!-- Instagram has no templates, and a lead with no number has
            nowhere for one to go. -->
            <InboxReplyClosed v-else :name="thread.name" :channel="thread.channel" :channel-label="platformName" :template="isWhatsApp && !!thread.phone" button-test="lead-send-template" data-test="window-closed" @template="emit('sendTemplate')" />
          </template>
        </InboxComposer>
      </div>
    </InboxFileStage>
  </div>
</template>
