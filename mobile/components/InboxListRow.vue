<script setup lang="ts">
import { nameInitials } from '../../utils/people'

// One conversation in the app's Inbox list, laid out as WhatsApp's: who, when,
// what was said last, and how many messages are waiting. Only the name: the
// number is inside the chat, under it.
//
// The buttons behind it are opened by composables/useRowSwipe.ts, which finds
// its way by the data- attributes and writes to these elements itself, so
// nothing here binds a transform.
interface RowStatus { key: string; tone: 'brand' | 'warning' | 'danger' | 'muted'; text: string; icon: 'ai' | 'dot' | 'clock' }
const props = defineProps<{
  rowKey: string
  name: string
  photoPath: string | null
  initials: string
  channel: string
  time: string
  preview: string
  unread: boolean
  /** Messages waiting; 0 on one marked unread by hand, which gets a dot. */
  count: number
  status: RowStatus | null
  windowLeft: { left: string; urgent: boolean } | null
  labels: { id: string; name: string; color: string }[]
  owner: string | null
  archived: boolean
  selecting: boolean
  selected: boolean
}>()
const emit = defineEmits<{ open: []; more: []; hold: []; unread: []; archive: [] }>()
const t = useT()

const { start, move, end, menu } = useLongPress<void>(() => {
  if (!props.selecting) emit('hold')
})
const TONE = { brand: 'text-brand-text', warning: 'text-warning-text', danger: 'text-danger-text', muted: 'text-ink-muted2' } as const
const act = 'absolute inset-y-0 left-full w-full text-[12.5px]'
const actLabel = 'flex h-full w-[76px] flex-col items-center justify-center gap-1 overflow-hidden whitespace-nowrap'
</script>

<template>
  <div class="relative overflow-hidden bg-surface" :data-row="rowKey" data-cy="inbox-row">
    <div data-acts class="absolute inset-0 overflow-hidden" style="visibility: hidden">
      <button type="button" :class="[act, 'bg-chip-bg text-ink-900']" data-cy="inbox-swipe-more" @click="emit('more')">
        <span data-act-label :class="actLabel">
          <svg width="22" height="22" viewBox="0 0 16 16" fill="currentColor" class="shrink-0" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" /></svg>
          {{ t('More', 'Más') }}
        </span>
      </button>
      <button type="button" :class="[act, 'bg-brand text-brand-on']" data-cy="inbox-swipe-unread" @click="emit('unread')">
        <span data-act-label :class="actLabel">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5" /><path d="M4 7.5l8 6 8-6" /></svg>
          {{ unread ? t('Read', 'Leída') : t('Unread', 'No leída') }}
        </span>
      </button>
      <button type="button" :class="[act, 'bg-ink-900 text-surface']" data-cy="inbox-swipe-archive" @click="emit('archive')">
        <span data-act-label :class="actLabel">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="4.5" rx="1.2" /><path d="M5 9v8.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" /></svg>
          {{ archived ? t('Unarchive', 'Desarchivar') : t('Archive', 'Archivar') }}
        </span>
      </button>
    </div>
    <button
      type="button"
      data-face
      class="relative flex min-h-[76px] w-full select-none items-center gap-3 border-b border-line-row bg-surface px-4 py-3 text-left [-webkit-touch-callout:none] [touch-action:pan-y] active:bg-surface-subtle data-[swiping]:!bg-surface"
      :aria-pressed="selecting ? selected : undefined"
      @click="emit('open')"
      @touchstart.passive="start($event, undefined)"
      @touchmove.passive="move"
      @touchend="end"
      @touchcancel="end"
      @contextmenu="menu($event, undefined)"
    >
      <span v-if="selecting" class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border" :class="selected ? 'border-brand bg-brand' : 'border-line-control bg-surface'">
        <svg v-if="selected" viewBox="0 0 16 16" class="h-3 w-3 text-brand-on" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8l3.5 3.5L13 5" /></svg>
      </span>
      <span class="relative flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-full bg-surface-subtle text-[15px] font-medium text-ink-700">
        <PatientsAvatar v-if="photoPath" :photo-path="photoPath" :initials="initials" :size="50" tone="muted" />
        <template v-else-if="initials">{{ initials }}</template>
        <svg v-else width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c0-3.6 3.1-5.5 7-5.5s7 1.9 7 5.5" /></svg>
        <span v-if="channel === 'whatsapp'" class="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border border-surface bg-[#25D366]" title="WhatsApp">
          <svg viewBox="0 0 24 24" class="h-[10px] w-[10px] fill-white" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.6 14.2c-.2.6-1.2 1.1-1.7 1.2-.4.1-1 .1-1.6-.1-.4-.1-.9-.3-1.5-.6-2.6-1.1-4.3-3.8-4.4-4-.1-.2-1-1.4-1-2.6 0-1.2.6-1.8.9-2.1.2-.2.5-.3.7-.3h.5c.2 0 .4 0 .5.4.2.5.7 1.7.7 1.8.1.1.1.3 0 .4-.1.2-.1.3-.3.4-.1.2-.3.4-.4.5-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.4 2.5 1.5.3.1.5.1.6-.1.2-.2.7-.8.9-1.1.2-.3.4-.2.6-.1.2.1 1.5.7 1.8.8.3.1.4.2.5.3.1.2.1.7-.1 1.3z" /></svg>
        </span>
        <span v-else class="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border border-surface bg-brand" :title="channel === 'in_app' ? t('In-app message', 'Mensaje en la app') : inboxChannelName(channel, t)">
          <svg viewBox="0 0 24 24" class="h-[10px] w-[10px] fill-white" aria-hidden="true"><path d="M4 4h16v12H7l-3 3z" /></svg>
        </span>
      </span>
      <span class="block min-w-0 flex-1">
        <span class="flex items-baseline gap-2">
          <span class="min-w-0 flex-1 truncate text-[16px] leading-[22px] text-ink-900" :class="unread ? 'font-semibold' : 'font-medium'" data-cy="inbox-row-name">{{ name }}</span>
          <span class="shrink-0 text-[12.5px]" :class="unread ? 'text-brand-text' : 'text-ink-muted'">{{ time }}</span>
        </span>
        <span class="flex min-h-5 items-center gap-2">
          <span class="min-w-0 flex-1 truncate text-[14px] leading-5" :class="unread ? 'text-ink-800' : 'text-ink-muted'">{{ preview }}</span>
          <span v-if="unread && count" class="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand px-1.5 text-[12px] font-semibold tabular-nums leading-none text-brand-on" data-cy="inbox-row-unread">{{ count > 99 ? '99+' : count }}<span class="sr-only">&nbsp;{{ t('unread', 'sin leer') }}</span></span>
          <span v-else-if="unread" class="mx-1 h-3 w-3 shrink-0 rounded-full bg-brand" data-cy="inbox-row-dot"><span class="sr-only">{{ t('Unread', 'No leída') }}</span></span>
        </span>
        <!-- One status line, the label dots and who has it -->
        <span v-if="status || labels.length || owner" class="mt-[3px] flex items-center gap-2">
          <span v-if="status" class="flex min-w-0 items-center gap-1.5 text-[12.5px] leading-[19px]" :class="TONE[status.tone]" :data-cy="`inbox-row-${status.key}`">
            <svg v-if="status.icon === 'ai'" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M8 1.5l1.6 4.2 4.4.3-3.4 2.8 1.1 4.3L8 10.8l-3.7 2.3 1.1-4.3L2 6l4.4-.3z" /></svg>
            <svg v-else-if="status.icon === 'clock'" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" class="shrink-0" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.2 1.6" /></svg>
            <span v-else class="h-[7px] w-[7px] shrink-0 rounded-full bg-current" aria-hidden="true" />
            <span class="truncate">{{ status.text }}</span>
            <span v-if="status.key !== 'window' && windowLeft" class="shrink-0" :class="windowLeft.urgent ? 'text-danger-text' : 'text-warning-text'" data-cy="inbox-row-window">· {{ windowLeft.left }}</span>
          </span>
          <span v-if="labels.length" class="flex shrink-0 items-center gap-1" role="img" :aria-label="labels.map((l) => l.name).join(', ')">
            <span v-for="l in labels" :key="l.id" class="h-2 w-2 rounded-full" :style="{ backgroundColor: l.color }" />
          </span>
          <!-- Who has it, as initials: the web list shows the same. -->
          <span v-if="owner" class="ml-auto flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full border border-chip-border bg-chip-bg px-1 text-[9.5px] font-semibold text-ink-700" :aria-label="t(`Assigned to ${owner}`, `Asignada a ${owner}`)" data-cy="inbox-row-owner">{{ nameInitials(owner) }}</span>
        </span>
      </span>
    </button>
  </div>
</template>
