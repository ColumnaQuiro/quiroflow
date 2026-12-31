<script setup lang="ts">
// What can be done to a conversation from the list, without opening it: from
// "Más" behind a swiped row (snooze, assign, labels) or with a finger held on
// the row, which adds what the swipe already shows (read/unread, archive).
// The second steps are the same pieces the open chat uses.
type Step = 'menu' | 'snooze' | 'assign' | 'labels'
const props = defineProps<{
  name: string
  full: boolean
  unread: boolean
  archived: boolean
  snoozedUntil: string | null
  timeZone?: string | null
  team: { id: string; full_name: string }[]
  me: string
  assignedTo: string | null
  labels: { id: string; name: string; color: string }[]
  appliedLabels: string[]
}>()
const emit = defineEmits<{
  close: []
  unread: []
  archive: []
  snooze: [at: string | null]
  assign: [memberId: string | null]
  'toggle-label': [id: string]
  'create-label': [name: string, color: string]
}>()
const t = useT()
const step = ref<Step>('menu')
const title = computed(() => ({ menu: props.name, snooze: t('Snooze', 'Posponer'), assign: t('Assign to', 'Asignar a'), labels: t('Labels', 'Etiquetas') })[step.value])
const assignee = computed(() => props.team.find((m) => m.id === props.assignedTo)?.full_name ?? t('Unassigned', 'Sin asignar'))
const item = 'flex min-h-12 w-full items-center gap-3 rounded-ctl px-3 text-left text-[15.5px] text-ink-900 active:bg-surface-subtle'
</script>

<template>
  <!-- app-sheet-ok: drawn inside the inbox pane (absolute), not over the whole app -->
  <div v-backdrop-close="() => emit('close')" class="absolute inset-0 z-40 flex flex-col justify-end bg-black/30 md:items-center md:justify-center" data-cy="inbox-row-menu">
    <div v-sheet-drag="() => emit('close')" role="dialog" aria-modal="true" :aria-label="title" class="flex max-h-[85%] w-full flex-col overflow-y-auto rounded-t-[22px] bg-surface px-3 pt-2.5 shadow-popover md:max-w-[380px] md:rounded-[18px] md:pt-4" style="padding-bottom: max(env(safe-area-inset-bottom), 1rem)">
      <div class="mx-auto mb-1 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <div class="flex min-h-11 items-center gap-1 px-1">
        <button v-if="step !== 'menu'" type="button" class="-ml-1 flex h-11 w-11 shrink-0 items-center justify-center text-brand-text" :aria-label="t('Back', 'Volver')" @click="step = 'menu'">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <p class="min-w-0 flex-1 truncate text-[17px] font-semibold text-ink-900" :class="step === 'menu' ? 'px-2' : ''">{{ title }}</p>
      </div>
      <template v-if="step === 'menu'">
        <button v-if="full" type="button" :class="item" data-cy="inbox-row-menu-unread" @click="emit('unread')">{{ unread ? t('Mark as read', 'Marcar como leída') : t('Mark as unread', 'Marcar como no leída') }}</button>
        <button type="button" :class="item" data-cy="inbox-row-menu-snooze" @click="step = 'snooze'">
          <span class="flex-1">{{ t('Snooze', 'Posponer') }}</span>
          <span v-if="snoozedUntil" class="text-[13.5px] text-ink-muted">{{ t('Snoozed', 'Pospuesta') }}</span>
        </button>
        <button type="button" :class="item" data-cy="inbox-row-menu-assign" @click="step = 'assign'">
          <span class="flex-1">{{ t('Assign to', 'Asignar a') }}</span>
          <span class="truncate text-[13.5px] text-ink-muted">{{ assignee }}</span>
        </button>
        <button type="button" :class="item" data-cy="inbox-row-menu-labels" @click="step = 'labels'">
          <span class="flex-1">{{ t('Labels', 'Etiquetas') }}</span>
          <span v-if="appliedLabels.length" class="text-[13.5px] tabular-nums text-ink-muted">{{ appliedLabels.length }}</span>
        </button>
        <button v-if="full" type="button" :class="item" data-cy="inbox-row-menu-archive" @click="emit('archive')">{{ archived ? t('Unarchive', 'Desarchivar') : t('Archive', 'Archivar') }}</button>
      </template>
      <InboxSnoozeOptions v-else-if="step === 'snooze'" :snoozed-until="snoozedUntil" :time-zone="timeZone" @snooze="(at: string) => emit('snooze', at)" @unsnooze="emit('snooze', null)" />
      <template v-else-if="step === 'assign'">
        <button
          v-for="m in [{ id: '', full_name: t('Nobody (unassigned)', 'Nadie (sin asignar)') }, ...team]"
          :key="m.id || 'none'"
          type="button"
          class="flex min-h-11 items-center rounded-ctl px-3 text-left text-[15px]"
          :class="(assignedTo ?? '') === m.id ? 'bg-brand-tint font-semibold text-brand-text' : 'text-ink-900'"
          @click="emit('assign', m.id || null)"
        >
          {{ m.id === me ? t(`${m.full_name} (me)`, `${m.full_name} (yo)`) : m.full_name }}
        </button>
      </template>
      <InboxLabelPicker v-else inline :labels="labels" :applied-ids="appliedLabels" @toggle-label="(id: string) => emit('toggle-label', id)" @create-label="(name: string, color: string) => emit('create-label', name, color)" />
    </div>
  </div>
</template>
