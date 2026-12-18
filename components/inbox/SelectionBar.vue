<script setup lang="ts">
// What replaces the search and filters while several conversations are
// selected ("Seleccionar varias"): how many, and what can be done to all of
// them at once. The page holds the selection and does the work; this says
// what was asked for.
//
// The assign menu shares the page's `assignMenuFor` with the thread's and the
// lead's own, so only one of them is open at a time, and the page's click
// outside `[data-assign-menu]` closes it.
const assignMenuFor = defineModel<'thread' | 'bulk' | 'lead' | null>('assignMenuFor', { required: true })

defineProps<{
  count: number
  view: 'active' | 'archived' | 'snoozed'
  team: { id: string; full_name: string }[]
  myId: string | null
  labels: { id: string; name: string; color: string }[]
}>()
const emit = defineEmits<{
  cancel: []
  assign: [memberId: string | null]
  toggleLabel: [labelId: string]
  createLabel: [name: string, color: string]
  markUnread: []
  archive: []
}>()

const t = useT()

function onCreateLabel(name: string, color: string) {
  emit('createLabel', name, color)
}
</script>

<template>
  <div role="region" :aria-label="t('Selection', 'Selección')" class="flex flex-col gap-2 border-b border-line-divider pb-2.5" data-cy="inbox-bulk">
    <div class="flex items-center gap-2">
      <strong class="flex-1 text-[13.5px] font-medium text-ink-900">{{ count === 1 ? t('1 selected', '1 seleccionada') : t(`${count} selected`, `${count} seleccionadas`) }}</strong>
      <button type="button" class="h-9 rounded-ctlSm px-2.5 text-[13px] font-normal text-ink-500 hover:text-ink-900" @click="emit('cancel')">{{ t('Cancel', 'Cancelar') }}</button>
    </div>
    <div class="flex flex-wrap items-center gap-1">
      <div class="relative" data-assign-menu>
        <button
          type="button"
          data-cy="inbox-bulk-assign"
          aria-haspopup="menu"
          :aria-expanded="assignMenuFor === 'bulk'"
          :disabled="count === 0"
          class="h-8 touch:h-11 rounded-ctl px-2.5 text-[13px] text-ink-700 hover:bg-surface-subtle disabled:opacity-50"
          @click.stop="assignMenuFor = assignMenuFor === 'bulk' ? null : 'bulk'"
        >
          {{ t('Assign to…', 'Asignar a…') }}
        </button>
        <div v-if="assignMenuFor === 'bulk'" role="menu" class="absolute left-0 top-[calc(100%+4px)] z-20 w-64 rounded-card border border-line bg-surface p-1.5 shadow-popover">
          <button v-for="m in team" :key="m.id" type="button" role="menuitem" class="flex min-h-9 touch:min-h-11 w-full items-center rounded-ctlSm px-2.5 text-left text-[14px] text-ink-900 hover:bg-surface-subtle" @click="emit('assign', m.id)">
            {{ m.id === myId ? t(`${m.full_name} (you)`, `${m.full_name} (tú)`) : m.full_name }}
          </button>
          <button type="button" role="menuitem" class="flex min-h-9 touch:min-h-11 w-full items-center rounded-ctlSm px-2.5 text-left text-[14px] text-ink-500 hover:bg-surface-subtle" @click="emit('assign', null)">
            {{ t('Unassigned', 'Sin asignar') }}
          </button>
        </div>
      </div>
      <InboxLabelPicker :labels="labels" :applied-ids="[]" @toggle-label="(id: string) => emit('toggleLabel', id)" @create-label="onCreateLabel" />
      <button type="button" data-cy="inbox-bulk-unread" class="h-8 touch:h-11 rounded-ctl px-2.5 text-[13px] text-ink-700 hover:bg-surface-subtle disabled:opacity-50" :disabled="count === 0" @click="emit('markUnread')">
        {{ t('Mark unread', 'Marcar no leídas') }}
      </button>
      <button type="button" data-cy="inbox-bulk-archive" class="h-8 touch:h-11 rounded-ctl px-2.5 text-[13px] text-ink-700 hover:bg-surface-subtle disabled:opacity-50" :disabled="count === 0" @click="emit('archive')">
        {{ view === 'archived' ? t('Unarchive', 'Desarchivar') : t('Archive', 'Archivar') }}
      </button>
    </div>
    <span class="text-[12px] text-ink-muted">{{ t('Archive, labels and read status are yours alone. Assigning is seen by the whole team.', 'Archivar, etiquetas y leídas son solo tuyas. Asignar lo ve todo el equipo.') }}</span>
  </div>
</template>
