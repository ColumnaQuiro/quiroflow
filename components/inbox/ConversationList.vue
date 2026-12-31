<script setup lang="ts" generic="C extends InboxListConversation">
import { snoozeStateOf, type SnoozeRow } from '~/utils/inboxSnooze'
import { inboxAvatarInitials, inboxChannelName, inboxLeadWindowPill, inboxListTime, inboxMessageWindowPill, inboxPreviewText, inboxSnoozeWhen, type InboxListConversation } from '~/utils/inboxListFormat'
import { CHANNEL_LABEL, type LeadConversation } from '~/composables/useGrowthConversations'
import type { InboxAiState } from '~/utils/inboxAiState'
import { whoAnswersLabel } from '~/utils/inboxWhoAnswers'

// The rows of the Inbox's conversation list, and "Load older conversations"
// under them. Lead conversations share the patient threads' list, in date
// order, not a section of their own: one person, one thread is the whole
// argument for merging these inboxes rather than shipping a second one. Each
// row: name and time, the last message, then one grey line of what it is
// (channel, deadline, the AI's state).
//
// Which rows, in which order, and what opening one does are the page's
// (pages/inbox.vue listRows); this draws them and says what was clicked. It is
// generic over the page's own conversation type (C), so what is clicked comes
// back as the page's object.
type Row = { kind: 'lead'; c: LeadConversation; at: number } | { kind: 'patient'; c: C; at: number }

const props = defineProps<{
  rows: Row[]
  selectedKey: string | null
  selectionMode: boolean
  selectedKeys: Set<string>
  view: 'active' | 'archived' | 'snoozed'
  labels: { id: string; name: string; color: string }[]
  patientDrafts: Set<string>
  patientAiStates: Record<string, InboxAiState>
  /** Who took each paused patient conversation, by name. */
  patientPausedBy: Record<string, string | null>
  myName: string | null
  /** The receptionist is writing nowhere in this clinic. */
  quiet: boolean
  /** What was written and not sent, by conversation. */
  unsent: Record<string, string>
  /** The photo of whoever a patient row is, or null (utils/inboxPhotos.ts). */
  photoOf: (c: C) => string | null
  leadOwners: Record<string, string>
  leadSnoozes: Record<string, SnoozeRow>
  leadReads: Record<string, string>
  // The page's clock, ticking once a minute, for the reply-window deadline.
  now: number
  memberName: (id: string | null | undefined) => string | null
  memberInitials: (id: string | null | undefined) => string
  hasMore: boolean
  loading: boolean
  loadingMore: boolean
  loadMoreFailed: boolean
}>()
const emit = defineEmits<{
  open: [c: C]
  openLead: [c: LeadConversation]
  prefetch: [c: C]
  cancelPrefetch: []
  prefetchLead: [c: LeadConversation]
  cancelLeadPrefetch: []
  loadMore: []
  /** Right-clicked: its menu, at the pointer (InboxRowMenu). */
  menu: [row: Row, e: MouseEvent]
}>()

const t = useT()

const channelName = (channel: string) => inboxChannelName(channel, t, CHANNEL_LABEL)
const listTime = (iso: string) => inboxListTime(iso, t)
const snoozeWhen = (iso: string) => inboxSnoozeWhen(iso, t)
const patientWindowPill = (c: C) => inboxMessageWindowPill(c.lastMessage, props.now)
const leadWindowPill = (c: LeadConversation) => inboxLeadWindowPill(c, props.now)
const leadSnoozeState = (c: LeadConversation) => snoozeStateOf(props.leadSnoozes[c.key], c.lastMessageAt, props.leadReads[c.key])
// Who has it, in the header's own words (InboxWhoAnswers).
const whoAnswers = (state: 'handling' | 'paused' | 'needs_human', by?: string | null) => whoAnswersLabel({ state, by: by ?? null }, props.myName, t, props.quiet)
// While choosing several, the browser's own: the bar above acts on them all.
function onMenu(row: Row, e: MouseEvent) {
  if (props.selectionMode) return
  e.preventDefault()
  emit('menu', row, e)
}
const labelOf = (id: string) => props.labels.find((l) => l.id === id)
</script>

<template>
  <template v-for="row in rows" :key="row.c.key">
    <button
      v-if="row.kind === 'lead'"
      type="button"
      class="flex w-full items-start gap-3 px-4 pt-3 text-left"
      :class="selectedKey === row.c.key && !selectionMode ? 'bg-chip-bg' : 'hover:bg-surface-subtle'"
      data-test="lead-row"
      :data-key="row.c.key"
      :aria-current="selectedKey === row.c.key && !selectionMode ? 'true' : undefined"
      @click="emit('openLead', row.c)"
      @contextmenu="onMenu(row, $event)"
      @mouseenter="emit('prefetchLead', row.c)"
      @mouseleave="emit('cancelLeadPrefetch')"
    >
      <PatientsAvatar v-if="row.c.photoPath" :photo-path="row.c.photoPath" :initials="row.c.initials" :size="36" tone="muted" />
      <span v-else class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-chip-bg text-[12px] font-medium text-ink-600">
        {{ row.c.initials }}
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-line-row pb-3">
        <div class="flex items-baseline justify-between gap-2">
          <span class="truncate text-[13.5px] text-ink-900 pii" :class="row.c.unread ? 'font-semibold' : 'font-normal'">{{ row.c.name }}</span>
          <span class="shrink-0 text-[11.5px] tabular-nums text-ink-faint">{{ listTime(row.c.lastMessageAt) }}</span>
        </div>
        <div class="flex items-center gap-2">
          <p class="min-w-0 flex-1 truncate text-[13px]" :class="row.c.unread ? 'text-ink-900' : 'text-ink-muted'">
            <template v-if="unsent[row.c.key]"><span class="font-medium text-ink-900" data-cy="inbox-row-unsent">{{ t('Not sent:', 'Sin enviar:') }}</span> {{ unsent[row.c.key] }}</template>
            <template v-else>
            <!-- Said before the message, not after: the row is truncated,
            and a marker at the end is the part that gets cut off. -->
            <span v-if="row.c.previewWasNotSent" class="text-ink-900">{{ t('Not sent ·', 'No enviado ·') }} </span><span class="pii">{{ row.c.preview }}</span>
            </template>
          </p>
          <span v-if="row.c.unread" role="img" class="h-[7px] w-[7px] shrink-0 rounded-full bg-brand" :aria-label="t('Unread', 'No leída')" />
        </div>
        <p class="flex min-w-0 items-center gap-1.5 text-[11.5px] text-ink-faint">
          <span class="min-w-0 flex-1 truncate">
            <!-- First, because the line truncates from the right and
            this is what kind of row it is. -->
            <span data-test="lead-badge">{{ t('Lead', 'Lead') }}</span>
            <span
              v-if="leadWindowPill(row.c)"
              :class="leadWindowPill(row.c)!.urgent ? 'font-medium text-ink-900' : ''"
              :title="t('They wrote last. A free reply is only possible within 24 hours of their message.', 'Escribió el último. Solo se puede responder libremente durante las 24 horas siguientes a su mensaje.')"
              data-cy="inbox-row-window"
            > · {{ t(`Expires in ${leadWindowPill(row.c)!.left}`, `Caduca en ${leadWindowPill(row.c)!.left}`) }}</span>
            <span v-if="leadSnoozeState(row.c) === 'follow_up'" class="font-medium text-ink-900"> · {{ t('Follow up', 'Seguimiento') }}</span>
            <span v-else-if="view === 'snoozed' && leadSnoozes[row.c.key]"> · {{ t('Back', 'Vuelve') }} {{ snoozeWhen(leadSnoozes[row.c.key]!.snoozed_until) }}</span>
            <span> · {{ channelName(row.c.channel) }}</span>
            <span v-if="row.c.hasDraft" data-test="draft-ready-badge"> · {{ t('Draft ready', 'Borrador listo') }}</span>
            <span v-else-if="row.c.aiState === 'handling'"> · {{ whoAnswers('handling') }}</span>
            <span v-else-if="row.c.aiState === 'paused'"> · {{ whoAnswers('paused', row.c.takenOverBy) }}</span>
            <span v-else-if="row.c.aiState === 'needs_human'" class="font-medium text-ink-900"> · {{ whoAnswers('needs_human') }}</span>
            <span v-else-if="row.c.aiState === 'blocked'" class="font-medium text-ink-900"> · {{ t('Blocked', 'Bloqueado') }}</span>
          </span>
          <span
            v-if="leadOwners[row.c.key]"
            class="shrink-0 tabular-nums text-ink-muted"
            :title="t(`Assigned to ${memberName(leadOwners[row.c.key])}`, `Asignada a ${memberName(leadOwners[row.c.key])}`)"
            data-cy="lead-row-owner"
          >{{ memberInitials(leadOwners[row.c.key]) }}</span>
        </p>
      </div>
    </button>
    <button
      v-else
      type="button"
      data-cy="inbox-row"
      :data-key="row.c.key"
      :aria-current="selectedKey === row.c.key && !selectionMode ? 'true' : undefined"
      class="flex w-full items-start gap-3 px-4 pt-3 text-left"
      :class="(selectedKey === row.c.key && !selectionMode) || selectedKeys.has(row.c.key) ? 'bg-chip-bg' : 'hover:bg-surface-subtle'"
      @click="emit('open', row.c)"
      @contextmenu="onMenu(row, $event)"
      @mouseenter="emit('prefetch', row.c)"
      @mouseleave="emit('cancelPrefetch')"
    >
      <span
        v-if="selectionMode"
        class="mt-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border"
        :class="selectedKeys.has(row.c.key) ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line-control bg-surface'"
        aria-hidden="true"
      >
        <svg v-if="selectedKeys.has(row.c.key)" viewBox="0 0 16 16" class="h-3 w-3" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 8l3.5 3.5L13 5" />
        </svg>
      </span>
      <PatientsAvatar v-if="photoOf(row.c)" :photo-path="photoOf(row.c)" :initials="inboxAvatarInitials(row.c.name)" :size="36" tone="muted" />
      <span v-else class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-chip-bg text-[12px] font-medium text-ink-600">
        {{ inboxAvatarInitials(row.c.name) }}
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-line-row pb-3">
        <div class="flex items-baseline justify-between gap-2">
          <p class="truncate text-[13.5px] text-ink-900 pii" :class="row.c.unread ? 'font-semibold' : 'font-normal'">{{ row.c.name }}</p>
          <span class="shrink-0 text-[11.5px] tabular-nums text-ink-faint">{{ listTime(row.c.lastMessage!.created_at) }}</span>
        </div>
        <div class="flex items-center gap-2">
          <p class="min-w-0 flex-1 truncate text-[13px]" :class="row.c.unread ? 'text-ink-900' : 'text-ink-muted'">
            <template v-if="unsent[row.c.key]"><span class="font-medium text-ink-900" data-cy="inbox-row-unsent">{{ t('Not sent:', 'Sin enviar:') }}</span> {{ unsent[row.c.key] }}</template>
            <template v-else>{{ row.c.lastMessage!.direction === 'outbound' ? t('You: ', 'Tú: ') : '' }}{{ inboxPreviewText(row.c.lastMessage!, t) }}</template>
          </p>
          <span v-if="row.c.unread" role="img" class="h-[7px] w-[7px] shrink-0 rounded-full bg-brand" :aria-label="t('Unread', 'No leída')" data-cy="inbox-row-unread" />
        </div>
        <p class="flex min-w-0 items-center gap-1.5 text-[11.5px] text-ink-faint">
          <span class="min-w-0 flex-1 truncate">
            <!-- The deadline first, as the line truncates from the
            right. In ink when it is close, not in a colour: only
            money keeps one on these screens. -->
            <span
              v-if="patientWindowPill(row.c)"
              :class="patientWindowPill(row.c)!.urgent ? 'font-medium text-ink-900' : 'text-ink-700'"
              :title="t('They wrote last. A free reply is only possible within 24 hours of their message.', 'Escribió el último. Solo se puede responder libremente durante las 24 horas siguientes a su mensaje.')"
              data-cy="inbox-row-window"
            >{{ t(`Expires in ${patientWindowPill(row.c)!.left}`, `Caduca en ${patientWindowPill(row.c)!.left}`) }} · </span>
            <span v-if="row.c.followUp" class="font-medium text-ink-900" data-cy="inbox-row-follow-up">{{ t('Follow up', 'Seguimiento') }} · </span>
            <span v-else-if="row.c.snoozedUntil" data-cy="inbox-row-snoozed">{{ t('Back', 'Vuelve') }} {{ snoozeWhen(row.c.snoozedUntil) }} · </span>
            <span :title="channelName(row.c.channel)">{{ channelName(row.c.channel) }}</span>
            <span v-if="row.c.patientId && patientDrafts.has(row.c.patientId)" data-test="draft-ready-badge"> · {{ t('Draft ready', 'Borrador listo') }}</span>
            <span v-else-if="row.c.patientId && patientAiStates[row.c.patientId] === 'handling'" data-cy="inbox-row-ai-handling"> · {{ whoAnswers('handling') }}</span>
            <span v-else-if="row.c.patientId && patientAiStates[row.c.patientId] === 'needs_human'" class="font-medium text-ink-900" data-cy="inbox-row-needs-human"> · {{ whoAnswers('needs_human') }}</span>
            <span v-else-if="row.c.patientId && patientAiStates[row.c.patientId] === 'paused'" data-cy="inbox-row-ai-paused"> · {{ whoAnswers('paused', patientPausedBy[row.c.patientId]) }}</span>
            <template v-for="lid in row.c.labelIds" :key="lid">
              <span class="ml-1.5 inline-flex items-center gap-1 text-ink-muted"><span class="h-1.5 w-1.5 rounded-full" :style="{ backgroundColor: labelOf(lid)?.color }" aria-hidden="true" />{{ labelOf(lid)?.name }}</span>
            </template>
          </span>
          <span
            v-if="row.c.assignedTo"
            class="shrink-0 tabular-nums text-ink-muted"
            :title="t(`Assigned to ${memberName(row.c.assignedTo)}`, `Asignada a ${memberName(row.c.assignedTo)}`)"
            data-cy="inbox-row-owner"
          >{{ memberInitials(row.c.assignedTo) }}</span>
        </p>
      </div>
    </button>
  </template>
  <div v-if="hasMore && !loading" class="px-4 py-3">
    <UiBtn variant="link" tone="ink" data-cy="inbox-load-more" :disabled="loadingMore" @click="emit('loadMore')">
      {{ loadingMore ? t('Loading…', 'Cargando…') : loadMoreFailed ? t(`Couldn't load them. Try again`, 'No se han podido cargar. Reintentar') : t('Load older conversations', 'Cargar conversaciones anteriores') }}
    </UiBtn>
  </div>
</template>
