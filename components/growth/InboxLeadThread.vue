<script setup lang="ts">
import type { LeadThread } from '~/composables/useGrowthLeadThread'
import { latestHandoverReason } from '~/utils/inboxAiState'
import { notesBetween, type InboxNote } from '~/utils/inboxNotes'
import { reactableMessage, reactionEmoji } from '~/utils/whatsappInbound'
import type { ReceptionistQuiet } from '~/composables/useReceptionistQuiet'

const props = defineProps<{
  thread: LeadThread
  sending: boolean
  drafting: boolean
  // Internal notes, as on a patient thread (the Inbox owns them, keyed
  // lead:<id>). Converting the lead takes them to the patient's thread.
  notes: InboxNote[]
  team: { id: string; full_name: string }[]
  myId: string | null
  noteSaving: boolean
  noteError?: string
  /** The receptionist is off or at its monthly limit: said in the thread (InboxAiBanner). */
  quiet?: ReceptionistQuiet
}>()
const noteMode = defineModel<boolean>('noteMode', { default: false })
const emit = defineEmits<{
  saveNote: [body: string, mentions: string[]]
  deleteNote: [id: string]
  back: []
  takeOver: []
  handBack: []
  markHandled: []
  send: [text: string]
  sendMedia: [media: { base64: string; mimeType: string; filename: string; kind: 'image' | 'video' | 'audio' | 'document' }]
  sendTemplate: []
  draftReply: []
  approveDraft: [text: string]
  discardDraft: []
  react: [messageId: string, emoji: string]
}>()

const t = useT()
const draft = ref('')
// The ··· menu's booking link goes in the reply box, as on a patient's
// thread (InboxChatActions): never sent from there.
defineExpose({ insert: (text: string) => { draft.value = draft.value.trim() ? `${draft.value.trimEnd()} ${text}` : text } })

// Why the receptionist handed this over, from the note it left in the thread.
const handoverReason = computed(() => latestHandoverReason(props.notes))

// Drafting only makes sense while a free-form reply is possible at all --
// outside WhatsApp's 24h window the approve button could only ever fail.
const canDraft = computed(
  () => props.thread.receptionistEnabled && props.thread.canReplyFreeText && props.thread.aiState !== 'blocked',
)

// The composer opens only once a person has taken the thread off the AI --
// two of them typing into the same conversation is the failure the banner
// exists to prevent. 'needs_human' counts as open because the AI has already
// stopped: there is nobody to take over from.
const aiIsAnswering = computed(() => props.thread.aiState === 'handling')
const channelBlocked = computed(() => props.thread.aiState === 'blocked')
const canReply = computed(() => !aiIsAnswering.value && !channelBlocked.value)

// Reacting on WhatsApp (ReactionPicker): inside the window, like a reply. One
// open at a time.
const canReact = computed(() => props.thread.channel === 'whatsapp' && props.thread.canReplyFreeText)
const reactingId = ref<string | null>(null)

function time(at: string) {
  return new Date(at).toLocaleString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/**
 * A dry-run rule records what it WOULD have sent instead of sending it.
 *
 * That row is an outbound whatsapp_message like any other, so without this it
 * renders as a message the clinic sent -- same bubble, same side, only the
 * word 'would_send' to tell them apart, and that word was being printed raw.
 * A message nobody received, shown as one that was, is the worst thing this
 * screen could say: it is the screen someone reads to decide whether the
 * automation is working.
 */
const isDryRun = (status: string) => status === 'would_send'

// When the file itself could not be signed (missing from storage), still
// say what kind of message it was.
function mediaLabel(type: string) {
  const labels: Record<string, [string, string]> = {
    image: ['Photo', 'Foto'],
    sticker: ['Sticker', 'Sticker'],
    video: ['Video', 'Vídeo'],
    audio: ['Voice note', 'Nota de voz'],
    document: ['Document', 'Documento'],
  }
  const [en, es] = labels[type] ?? ['Attachment', 'Adjunto']
  return t(en, es)
}

function statusLabel(status: string) {
  if (status === 'would_send') return t('would have been sent', 'se habría enviado')
  if (status === 'received') return t('received', 'recibido')
  if (status === 'delivered') return t('delivered', 'entregado')
  if (status === 'read') return t('read', 'leído')
  if (status === 'pending') return t('sending', 'enviando')
  if (status === 'sent') return t('sent', 'enviado')
  if (status === 'failed') return t('failed', 'fallido')
  return status
}

// Each note sits after the message it was written after, as on a patient thread.
const notesBefore = (i: number) => notesBetween(props.notes, i === 0 ? null : props.thread.messages[i - 1]!.at, props.thread.messages[i]!.at)
const notesAfterLast = computed(() => notesBetween(props.notes, props.thread.messages.at(-1)?.at ?? null, null))
watch(() => props.notes.length, (now, before) => {
  if (now > before && nearBottom()) toBottom()
})

function submit() {
  if (!draft.value.trim() || props.sending) return
  emit('send', draft.value)
  draft.value = ''
}

// Files and voice notes are WhatsApp only (see InboxComposer).
const { showToast } = useToast()
const isWhatsApp = computed(() => !['instagram', 'messenger', 'webchat'].includes(props.thread.channel))
const platformName = computed(() => (props.thread.channel === 'messenger' ? 'Messenger' : 'Instagram'))

// Opens at the newest message and stays there as messages arrive -- unless
// somebody has scrolled up to read, who is left where they are. Their own
// reply always brings them down to it.
const scroller = ref<HTMLElement | null>(null)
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
    <div class="flex min-h-16 shrink-0 flex-wrap items-center gap-1 border-b border-line bg-surface px-3 py-2.5 sm:pl-6 sm:pr-4">
      <button
        type="button"
        class="flex h-9 touch:h-11 w-9 touch:w-11 shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle md:hidden"
        :aria-label="t('Back to conversations', 'Volver a conversaciones')"
        :title="t('Back to conversations', 'Volver a conversaciones')"
        @click="emit('back')"
      >
        <svg width="8" height="13" viewBox="0 0 8 13" fill="none" aria-hidden="true"><path d="M7 1L1 6.5L7 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <!-- min-w on a phone so the actions after it (convert, assign) wrap
      onto a second row, as on a patient thread, instead of squeezing the
      name to its first letter. -->
      <div class="min-w-[11rem] flex-1 md:min-w-0">
        <p class="truncate text-[15px] font-semibold text-ink-900">{{ thread.name }}</p>
        <p class="truncate text-[12.5px] text-ink-muted2">
          {{ t('Lead', 'Contacto') }}<template v-if="thread.phone"> · {{ thread.phone }}</template>
          <template v-if="thread.source"> · {{ thread.source }}</template>
        </p>
      </div>
      <!-- The Inbox puts who it is assigned to here, as on a patient thread. -->
      <slot name="actions" />
    </div>

    <InboxAiBanner
      line
      :state="thread.aiState"
      kind="lead"
      :taken-over-by="thread.takenOverBy"
      :reason="handoverReason"
      :quiet="quiet ?? null"
      @take-over="emit('takeOver')"
      @hand-back="emit('handBack')"
      @mark-handled="emit('markHandled')"
    />

    <div ref="scroller" class="min-h-0 flex-1 space-y-2.5 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6" data-test="lead-messages">
      <p v-if="!thread.messages.length" class="py-8 text-center text-[12px] text-ink-faint">
        {{ t('No messages yet.', 'Aún no hay mensajes.') }}
      </p>

      <template v-for="(message, i) in thread.messages" :key="message.id">
      <InboxNoteBubble v-for="n in notesBefore(i)" :key="n.id" :note="n" :team="team" :mine="n.author_id === myId" @delete="emit('deleteNote', n.id)" />
      <!-- A reaction stored as its own line (before reactions went on the
      message, or to one QuiroFlow does not have): small, not a bubble. -->
      <p v-if="reactionEmoji(message.text) && !message.mediaType" class="flex justify-center text-[12px] text-ink-muted" data-cy="lead-reaction-line">
        {{ t(`Reacted with ${reactionEmoji(message.text)} · ${time(message.at)}`, `Ha reaccionado con ${reactionEmoji(message.text)} · ${time(message.at)}`) }}
      </p>
      <div
        v-else
        class="group flex flex-col gap-1"
        :class="message.from === 'lead' ? 'items-start' : 'items-end'"
      >
        <p
          class="relative max-w-[70%] whitespace-pre-wrap rounded-[14px] px-3 py-2 text-[13.5px] leading-[1.45] [overflow-wrap:anywhere]"
          :class="isDryRun(message.status)
            ? 'rounded-br-[4px] border border-dashed border-line-control bg-surface-subtle text-ink-muted'
            : message.from === 'lead'
              ? 'rounded-bl-[4px] bg-chip-bg text-ink-900'
              : 'rounded-br-[4px] bg-ink-900 text-surface'"
          :data-test="isDryRun(message.status) ? 'dry-run-message' : undefined"
        >
          <img v-if="message.mediaUrl && (message.mediaType === 'image' || message.mediaType === 'sticker')" :src="message.mediaUrl" alt="" class="mb-1 max-h-72 max-w-full rounded-ctl object-contain" data-test="lead-media" />
          <video v-else-if="message.mediaUrl && message.mediaType === 'video'" :src="message.mediaUrl" controls class="mb-1 max-w-full rounded-ctl" data-test="lead-media" />
          <audio v-else-if="message.mediaUrl && message.mediaType === 'audio'" :src="message.mediaUrl" controls class="mb-1 max-w-full" data-test="lead-media" />
          <a v-else-if="message.mediaUrl" :href="message.mediaUrl" target="_blank" rel="noopener" class="mb-1 block font-normal underline" :class="message.from === 'lead' ? 'text-ink-900' : 'text-surface decoration-surface/60'" data-test="lead-media">{{ message.mediaFilename || t('Open the file', 'Abrir el archivo') }}</a>
          <span v-else-if="message.mediaType" class="block italic opacity-70">{{ mediaLabel(message.mediaType) }}</span>
          <!-- A template's text is not stored, only its name: say what was
          sent instead of drawing an empty bubble. -->
          <span v-if="!message.text && message.templateName" class="italic opacity-80" data-test="lead-template-message">{{ t('Template', 'Plantilla') }} «{{ message.templateName }}»</span>
          <template v-else>{{ message.text }}</template>
          <InboxReactionBadge :contact="message.reaction" :clinic="message.clinicReaction" :side="message.from === 'lead' ? 'left' : 'right'" />
          <InboxReactionPicker
            v-if="canReact && !isDryRun(message.status) && reactableMessage({ channel: message.channel, status: message.status, body_preview: message.text, media_type: message.mediaType, created_at: message.at, pending: message.id.startsWith('pending:') })"
            :open="reactingId === message.id"
            :current="message.clinicReaction"
            :side="message.from === 'lead' ? 'left' : 'right'"
            @update:open="reactingId = $event ? message.id : reactingId === message.id ? null : reactingId"
            @pick="emit('react', message.id, $event)"
          />
        </p>
        <span v-if="message.reaction || message.clinicReaction" class="h-2.5" aria-hidden="true" />
        <!-- Status comes off the row Meta acknowledged, so "delivered" here
        means delivered. A reply the AI receptionist sent on its own says so
        -- for the team; the lead got the message alone. -->
        <span class="flex items-center gap-1 text-[11px]" :class="isDryRun(message.status) ? 'text-warning-text' : message.status === 'failed' ? 'text-warning-text' : 'text-ink-faint'">
          <span v-if="message.sentByAi" class="font-medium uppercase tracking-[.04em] text-ink-700" data-test="lead-message-ai">{{ t('AI receptionist', 'Recepcionista IA') }} ·</span>
          <template v-if="isDryRun(message.status)">
            {{ t('Test run · not sent', 'Prueba · no enviado') }} ·
          </template>
          {{ time(message.at) }}<template v-if="message.templateName && message.text"> · {{ message.templateName }}</template>
          <!-- Ours: the ticks a patient thread shows, clock to blue double
          check, named for a screen reader. Theirs need none. A test run keeps
          its words, because no tick is true of a message nobody was sent. -->
          <template v-if="message.from === 'clinic' && !isDryRun(message.status)">
            <template v-if="message.status === 'failed'"> · {{ statusLabel(message.status) }}</template>
            <InboxMessageStatus :status="message.status" light :title="statusLabel(message.status)" :aria-label="statusLabel(message.status)" data-test="lead-message-status" />
          </template>
          <template v-else-if="isDryRun(message.status)"> · {{ statusLabel(message.status) }}</template>
        </span>
      </div>
      </template>
      <InboxNoteBubble v-for="n in notesAfterLast" :key="n.id" :note="n" :team="team" :mine="n.author_id === myId" @delete="emit('deleteNote', n.id)" />
    </div>

    <!-- A note can be left whatever state the reply box is in -- the AI
    answering, the window shut -- since it is never sent to anybody. -->
    <div v-if="thread.messages.length && !noteMode" class="flex shrink-0 px-3 pb-2 sm:px-6">
      <button type="button" class="flex h-8 items-center gap-1.5 rounded-ctl px-2 text-[12.5px] font-normal text-ink-600 hover:bg-surface-subtle hover:text-ink-900" :title="t('Only the team sees it', 'Solo la ve el equipo')" data-cy="lead-note-open" @click="noteMode = true">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M10.5 2.5l3 3-7.5 7.5H3v-3z" /></svg>
        {{ t('Internal note', 'Nota interna') }}
      </button>
    </div>
    <div v-if="noteMode" class="shrink-0 border-t border-line bg-surface p-3">
      <InboxNoteComposer :team="team" :my-id="myId" :saving="noteSaving" :error="noteError" @save="(body, mentions) => emit('saveNote', body, mentions)" @cancel="noteMode = false" />
    </div>

    <!-- The receptionist's draft, waiting on a person: the same card a
    patient's draft waits in (InboxAiDraftCard). The model writes, a human
    decides, and nothing reaches anyone unread. -->
    <div v-if="thread.draft && !noteMode" class="shrink-0 border-t border-brand-tintBorder bg-brand-tint p-3" data-test="lead-draft">
      <InboxAiDraftCard :draft="thread.draft" :at="thread.draftAt" :sending="sending" @approve="(text) => emit('approveDraft', text)" @discard="emit('discardDraft')" />
    </div>

    <template v-if="noteMode" />
    <div v-else-if="aiIsAnswering" class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-surface p-3">
      <span class="text-[12px] text-ink-muted">
        {{ t('The AI is answering this conversation. Take over to write the reply yourself.', 'La IA está respondiendo esta conversación. Toma el control para escribir tú la respuesta.') }}
      </span>
      <div class="flex items-center gap-2">
        <UiBtn
          v-if="canDraft && !thread.draft"
          variant="secondary"
          size="sm"
          :disabled="drafting"
          data-test="draft-lead-reply"
          @click="emit('draftReply')"
        >
          {{ drafting ? t('Drafting…', 'Redactando…') : t('Draft a reply', 'Redactar respuesta') }}
        </UiBtn>
        <UiBtn variant="secondary" size="sm" @click="emit('takeOver')">{{ t('Take over', 'Tomar el control') }}</UiBtn>
      </div>
    </div>

    <div v-else-if="channelBlocked" class="shrink-0 border-t border-line bg-surface p-3">
      <span class="text-[12px] text-danger-text">
        {{ t('Nothing can be sent until the number is reconnected.', 'No se puede enviar nada hasta reconectar el número.') }}
      </span>
    </div>

    <!-- WhatsApp refuses free text more than 24h after the last inbound
    message. Said here rather than discovered on send, because the alternative
    is someone writing a careful reply and losing it to a 400. -->
    <div v-else-if="!thread.canReplyFreeText" class="shrink-0 bg-surface px-3 pb-4 pt-1 sm:px-6" data-test="window-closed">
      <div class="flex items-center justify-between gap-3">
        <p class="flex items-start gap-2 text-[12.5px] leading-snug text-ink-500">
          <svg width="15" height="15" viewBox="0 0 16 16" class="mt-px shrink-0 text-ink-900" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
          <template v-if="isWhatsApp">{{ t(`${thread.name} hasn't written in the last 24 hours, so WhatsApp only accepts an approved template.`, `${thread.name} no ha escrito en las últimas 24 horas, así que WhatsApp solo admite una plantilla aprobada.`) }}</template>
          <template v-else>{{ t(`${thread.name} hasn't written in the last 24 hours. ${platformName} doesn't allow a reply until they write again.`, `${thread.name} no ha escrito en las últimas 24 horas. ${platformName} no permite responder hasta que vuelva a escribir.`) }}</template>
        </p>
        <!-- Instagram has no templates, and a lead with no number has nowhere
        for one to go. -->
        <UiBtn v-if="isWhatsApp && thread.phone" variant="primary" size="sm" data-test="lead-send-template" @click="emit('sendTemplate')">
          {{ t('Send template', 'Enviar plantilla') }}
        </UiBtn>
      </div>
    </div>

    <!-- The patient thread's own message bar (InboxComposer), so the two
    cannot drift apart again. -->
    <div v-else-if="canReply" class="shrink-0 border-t border-line bg-surface p-3" data-test="lead-composer">
      <InboxComposer
        v-model="draft"
        :sending="sending"
        :media="isWhatsApp"
        :channel="thread.channel"
        @send="submit"
        @media="(media) => emit('sendMedia', media)"
        @error="(message) => showToast(message, 'error')"
      >
        <!-- Useful even with a person holding the thread: a starting point
        beats a blank box, and they still edit and send it themselves. -->
        <template #actions>
          <button
            v-if="canDraft && !thread.draft"
            type="button"
            class="h-9 touch:h-11 shrink-0 rounded-ctl border border-line-control bg-surface px-3 text-[13.5px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50"
            :disabled="drafting || sending"
            data-test="draft-lead-reply"
            @click="emit('draftReply')"
          >
            {{ drafting ? t('Drafting…', 'Redactando…') : t('Draft a reply', 'Redactar respuesta') }}
          </button>
        </template>
      </InboxComposer>
    </div>
  </div>
</template>
