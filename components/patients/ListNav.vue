<script setup lang="ts">
// The patient list's second column, from lg up (canvas «Lista de pacientes ·
// lujo y simplicidad», B, chosen 19 Dec 2026): who to show -- everyone,
// active, inactive -- then every list and every segment, each with how many
// it holds. It replaces the three tabs (AudienceTabs) on a wide screen;
// pressing «Listas» or «Segmentos» still opens their overview, with the
// email and WhatsApp counts and the import.
//
// A list's or segment's own actions (import, rename, delete) sit behind a
// «···» that appears on hover, where its count was.
export type StatusView = 'any' | 'active' | 'inactive'
export interface NavItem {
  id: string
  name: string
  shared: boolean
  count: number | undefined
  manageable: boolean
}

defineProps<{
  /** The status picked, or null while a list or a segment is open. */
  status: StatusView | null
  statusCounts: Record<StatusView, number | null>
  lists: NavItem[]
  segments: NavItem[]
  activeListId: string | null
  activeSegmentId: string | null
  overview: 'lists' | 'segments' | null
  canImport: boolean
}>()
const emit = defineEmits<{
  status: [view: StatusView]
  openList: [id: string]
  openSegment: [id: string]
  overview: [kind: 'lists' | 'segments']
  createList: []
  createSegment: []
  importList: [id: string]
  renameList: [id: string]
  deleteList: [id: string]
  renameSegment: [id: string]
  deleteSegment: [id: string]
}>()
const t = useT()

const STATUS = computed<{ value: StatusView; label: string }[]>(() => [
  { value: 'any', label: t('Everyone', 'Todos') },
  { value: 'active', label: t('Active', 'Activos') },
  { value: 'inactive', label: t('Inactive', 'Inactivos') },
])

const menuFor = ref<string | null>(null)
function onDocPointer(e: PointerEvent) {
  if (!menuFor.value) return
  const target = e.target as HTMLElement | null
  if (!target?.closest('[data-nav-menu]')) menuFor.value = null
}
onMounted(() => document.addEventListener('pointerdown', onDocPointer))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointer))

function act(fn: () => void) {
  menuFor.value = null
  fn()
}
const itemClass = (on: boolean) =>
  [
    'group flex h-8 w-full items-center gap-2.5 rounded-ctl px-2.5 text-left text-[13px] outline-none focus-visible:shadow-focus touch:h-11',
    on ? 'bg-surface-subtle font-medium text-ink-900' : 'text-ink-700 hover:bg-surface-subtle',
  ].join(' ')
</script>

<template>
  <nav
    :aria-label="t('Patients, lists and segments', 'Pacientes, listas y segmentos')"
    data-cy="patients-nav"
    class="flex w-[240px] shrink-0 flex-col overflow-y-auto border-r border-line-divider bg-surface px-3 pb-8 pt-5"
  >
    <p class="px-2.5 pb-3 text-[19px] font-semibold tracking-tightTitle text-ink-900" aria-hidden="true">{{ t('Patients', 'Pacientes') }}</p>

    <button
      v-for="s in STATUS"
      :key="s.value"
      type="button"
      :data-cy="`status-view-${s.value}`"
      :aria-current="status === s.value && !overview ? 'page' : undefined"
      :class="itemClass(status === s.value && !overview)"
      @click="emit('status', s.value)"
    >
      <span class="min-w-0 flex-1 truncate">{{ s.label }}</span>
      <span class="tabular-nums text-[12px] font-normal text-ink-faint">{{ statusCounts[s.value] ?? '' }}</span>
    </button>

    <template
      v-for="group in ([
        { kind: 'lists', label: t('Lists', 'Listas'), add: t('New list', 'Nueva lista'), items: lists, active: activeListId },
        { kind: 'segments', label: t('Segments', 'Segmentos'), add: t('New segment', 'Nuevo segmento'), items: segments, active: activeSegmentId },
      ] as const)"
      :key="group.kind"
    >
      <div class="flex items-center justify-between pb-1 pl-2.5 pt-5">
        <button
          type="button"
          :data-cy="`nav-${group.kind}`"
          :aria-current="overview === group.kind ? 'page' : undefined"
          class="rounded-ctlSm text-[12.5px] outline-none hover:text-ink-900 focus-visible:shadow-focus"
          :class="overview === group.kind ? 'font-medium text-ink-900' : 'text-ink-muted'"
          @click="emit('overview', group.kind)"
        >
          {{ group.label }}
        </button>
        <button
          type="button"
          :data-cy="`nav-${group.kind}-create`"
          :aria-label="group.add"
          :data-tip="group.add"
          class="flex h-7 w-7 items-center justify-center rounded-ctl text-ink-muted outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11 touch:w-11"
          @click="group.kind === 'lists' ? emit('createList') : emit('createSegment')"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" class="h-3.5 w-3.5"><path d="M8 3v10M3 8h10" /></svg>
        </button>
      </div>

      <div v-for="item in group.items" :key="item.id" class="group/item relative" data-nav-menu>
        <button
          type="button"
          :data-cy="group.kind === 'lists' ? 'nav-list' : 'nav-segment'"
          :aria-current="group.active === item.id ? 'page' : undefined"
          :class="itemClass(group.active === item.id)"
          @click="group.kind === 'lists' ? emit('openList', item.id) : emit('openSegment', item.id)"
        >
          <svg v-if="group.kind === 'lists'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-muted"><path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" /></svg>
          <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-muted"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
          <span class="min-w-0 flex-1 truncate">{{ item.name }}</span>
          <svg v-if="!item.shared" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" class="h-3 w-3 shrink-0 text-ink-faint" role="img" :aria-label="t('Private', 'Privado')">
            <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" /><path d="M5.5 7V5.5a2.5 2.5 0 0 1 5 0V7" />
          </svg>
          <span class="tabular-nums text-[12px] font-normal text-ink-faint" :class="item.manageable ? 'group-hover/item:invisible touch:invisible' : ''">{{ item.count ?? '' }}</span>
        </button>
        <button
          v-if="item.manageable"
          type="button"
          :data-cy="group.kind === 'lists' ? 'nav-list-menu' : 'nav-segment-menu'"
          :aria-label="t(`More actions for ${item.name}`, `Más acciones de ${item.name}`)"
          :aria-expanded="menuFor === `${group.kind}:${item.id}`"
          aria-haspopup="menu"
          class="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-ctlSm text-ink-700 outline-none hover:bg-line-divider focus-visible:opacity-100 focus-visible:shadow-focus group-hover/item:opacity-100"
          :class="menuFor === `${group.kind}:${item.id}` ? 'opacity-100' : 'opacity-0 touch:opacity-100'"
          @click="menuFor = menuFor === `${group.kind}:${item.id}` ? null : `${group.kind}:${item.id}`"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="h-4 w-4"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
        </button>
        <div
          v-if="menuFor === `${group.kind}:${item.id}`"
          role="menu"
          class="absolute right-0 top-[calc(100%+4px)] z-30 w-[210px] rounded-card border border-line bg-surface p-1.5 text-[13px] text-ink-800 shadow-popover"
          @keydown.esc="menuFor = null"
        >
          <button v-if="group.kind === 'lists' && canImport" type="button" role="menuitem" data-cy="nav-list-import" class="flex h-[34px] w-full items-center rounded-ctl px-2.5 text-left hover:bg-surface-subtle touch:h-11" @click="act(() => emit('importList', item.id))">
            {{ t('Import into this list', 'Importar a esta lista') }}
          </button>
          <button type="button" role="menuitem" :data-cy="group.kind === 'lists' ? 'nav-list-rename' : 'nav-segment-rename'" class="flex h-[34px] w-full items-center rounded-ctl px-2.5 text-left hover:bg-surface-subtle touch:h-11" @click="act(() => (group.kind === 'lists' ? emit('renameList', item.id) : emit('renameSegment', item.id)))">
            {{ t('Rename or make private', 'Renombrar o hacer privado') }}
          </button>
          <button type="button" role="menuitem" :data-cy="group.kind === 'lists' ? 'nav-list-delete' : 'nav-segment-delete'" class="flex h-[34px] w-full items-center rounded-ctl px-2.5 text-left text-danger-text hover:bg-surface-subtle touch:h-11" @click="act(() => (group.kind === 'lists' ? emit('deleteList', item.id) : emit('deleteSegment', item.id)))">
            {{ t('Delete', 'Eliminar') }}
          </button>
        </div>
      </div>
      <p v-if="group.items.length === 0" class="px-2.5 py-1.5 text-[12.5px] text-ink-faint">
        {{ group.kind === 'lists' ? t('No lists yet', 'Todavía no hay listas') : t('No segments yet', 'Todavía no hay segmentos') }}
      </p>
    </template>
  </nav>
</template>
