<script setup lang="ts">
import type { InboxRowMenuTarget } from '~/utils/inboxListFormat'

// The right-click menu of a conversation in the web Inbox's list: what its ···
// does, without opening it (opening it is what marks it read). Each action is
// the page's own; this draws them where the pointer was. Labels, assigning and
// snoozing open in place, with a way back, as in the ··· (InboxChatActions).
const props = defineProps<{
  target: InboxRowMenuTarget
  x: number
  y: number
  labels: { id: string; name: string; color: string }[]
  /** Read live, not from `target`: ticking one keeps the menu open. */
  appliedLabelIds: string[]
  team: { id: string; full_name: string }[]
  myId: string | null
}>()
const emit = defineEmits<{
  close: []
  unread: [on: boolean]
  archive: [on: boolean]
  assign: [memberId: string | null]
  snooze: [at: string | null]
  toggleLabel: [id: string]
  createLabel: [name: string, color: string]
}>()

const t = useT()
const root = ref<HTMLElement | null>(null)
const open = ref(true)
useDismissOnOutside(root, open)
watch(open, (now) => {
  if (!now) emit('close')
})
const view = ref<'menu' | 'labels' | 'assign' | 'snooze'>('menu')

// Where the pointer was, moved in as far as it takes to fit: measured once it
// is drawn, and again when a taller step opens. Focus goes in with it, and
// back to the row when it closes.
const place = ref({ left: props.x, top: props.y })
const EDGE = 8
async function settle() {
  await nextTick()
  const el = root.value
  if (!el) return
  place.value = {
    left: Math.max(EDGE, Math.min(props.x, window.innerWidth - el.offsetWidth - EDGE)),
    top: Math.max(EDGE, Math.min(props.y, window.innerHeight - el.offsetHeight - EDGE)),
  }
  el.querySelector<HTMLElement>('button')?.focus()
}
let before: HTMLElement | null = null
onMounted(() => {
  before = document.activeElement as HTMLElement | null
  void settle()
})
onBeforeUnmount(() => before?.focus())
watch(view, settle)
watch(() => [props.x, props.y, props.target.key], () => {
  view.value = 'menu'
  void settle()
})
function move(e: KeyboardEvent, by: 1 | -1) {
  if ((e.target as HTMLElement).tagName === 'INPUT') return
  e.preventDefault()
  const items = [...(root.value?.querySelectorAll<HTMLElement>('button') ?? [])]
  items[(items.indexOf(document.activeElement as HTMLElement) + by + items.length) % items.length]?.focus()
}

function run(action: () => void) {
  action()
  emit('close')
}
const row = 'flex min-h-10 touch:min-h-11 w-full items-center gap-2 rounded-ctlSm px-3 text-left text-[14px] text-ink-900 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle'
const owners = computed(() => [
  ...props.team.map((m) => ({ id: m.id as string | null, name: m.id === props.myId ? t(`${m.full_name} (you)`, `${m.full_name} (tú)`) : m.full_name })),
  { id: null, name: t('Unassigned', 'Sin asignar') },
])
</script>

<template>
  <Teleport to="body">
    <div
      ref="root"
      role="menu"
      :aria-label="t(`Actions for ${target.name}`, `Acciones de ${target.name}`)"
      class="fixed z-50 max-h-[calc(100dvh-16px)] overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-popover"
      :class="view === 'menu' ? 'w-56' : 'w-72'"
      :style="{ left: `${place.left}px`, top: `${place.top}px` }"
      data-cy="inbox-row-menu"
      @contextmenu.prevent
      @keydown.down="move($event, 1)"
      @keydown.up="move($event, -1)"
      @keydown.tab="emit('close')"
    >
      <template v-if="view === 'menu'">
        <button type="button" role="menuitem" :class="row" data-cy="row-menu-unread" @click="run(() => emit('unread', !target.unread))">
          {{ target.unread ? t('Mark as read', 'Marcar como leída') : t('Mark as unread', 'Marcar como no leída') }}
        </button>
        <button v-if="target.labels" type="button" role="menuitem" :class="row" data-cy="row-menu-labels" @click="view = 'labels'">{{ t('Labels…', 'Etiquetas…') }}</button>
        <button type="button" role="menuitem" :class="row" data-cy="row-menu-assign" @click="view = 'assign'">{{ t('Assign to…', 'Asignar a…') }}</button>
        <button type="button" role="menuitem" :class="row" data-cy="row-menu-snooze" @click="view = 'snooze'">{{ t('Snooze…', 'Posponer…') }}</button>
        <button v-if="target.archivable" type="button" role="menuitem" :class="row" data-cy="row-menu-archive" @click="run(() => emit('archive', !target.archived))">
          {{ target.archived ? t('Unarchive', 'Desarchivar') : t('Archive', 'Archivar') }}
        </button>
      </template>
      <template v-else>
        <UiBtn variant="link" class="mb-1 h-9 px-1.5" @click="view = 'menu'">‹ {{ t('Back', 'Volver') }}</UiBtn>
        <InboxLabelPicker
          v-if="view === 'labels'"
          inline
          :labels="labels"
          :applied-ids="appliedLabelIds"
          @toggle-label="(id: string) => emit('toggleLabel', id)"
          @create-label="(name: string, color: string) => emit('createLabel', name, color)"
        />
        <div v-else-if="view === 'assign'" role="group" :aria-label="t('Assign to', 'Asignar a')">
          <button v-for="m in owners" :key="m.id ?? 'none'" type="button" role="menuitemradio" :aria-checked="target.assignedTo === m.id" :class="row" data-cy="row-menu-owner" @click="run(() => emit('assign', m.id))">
            <span class="flex-1" :class="m.id ? '' : 'text-ink-500'">{{ m.name }}</span>
            <svg v-if="target.assignedTo === m.id" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
        </div>
        <InboxSnoozeOptions v-else :snoozed-until="target.snoozedUntil" @snooze="(at: string) => run(() => emit('snooze', at))" @unsnooze="run(() => emit('snooze', null))" />
      </template>
    </div>
  </Teleport>
</template>
