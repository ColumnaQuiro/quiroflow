<script setup lang="ts">
// The funnel beside the Inbox's search: everything that narrows the list
// besides the two pills -- unread, expiring, a label, unassigned, the AI's
// states, leads or patients -- and the archived and snoozed lists. Grey, with
// how many are on, whenever any of it is (the «lujo y simplicidad» rules: one
// pill group visible, the rest behind a funnel). Picking one closes the menu,
// so the list it narrowed is in sight at once and nothing sits over its first
// rows.
//
// The filters are the page's (pages/inbox.vue reads them to load the list);
// this sets them. `select` asks the page to enter selection mode.
const view = defineModel<'active' | 'archived' | 'snoozed'>('view', { required: true })
const tab = defineModel<'all' | 'unassigned'>('tab', { required: true })
const unreadOnly = defineModel<boolean>('unreadOnly', { required: true })
const expiringOnly = defineModel<boolean>('expiringOnly', { required: true })
const replyFilter = defineModel<'all' | 'needs_reply' | 'awaiting_patient'>('replyFilter', { required: true })
const labelFilter = defineModel<string | null>('labelFilter', { required: true })
const aiFilter = defineModel<'all' | 'ai_handling' | 'needs_human' | 'draft_ready'>('aiFilter', { required: true })
const sourceFilter = defineModel<'all' | 'leads' | 'patients'>('sourceFilter', { required: true })

const props = defineProps<{
  hasGrowth: boolean
  labels: { id: string; name: string; color: string }[]
  counts: {
    unread: number
    expiring: number
    unassigned: number
    patientUnread: number
    leadUnread: number
    draftReady: number
    needsHuman: number
    aiHandling: number
  }
}>()
const emit = defineEmits<{ select: [] }>()

const t = useT()

const menuRow = 'flex min-h-9 touch:min-h-11 w-full items-center gap-2 rounded-ctlSm px-2.5 text-left text-[13.5px] text-ink-700 hover:bg-surface-subtle'
const menuHeading = 'px-2.5 pb-1 pt-2 text-[11.5px] text-ink-muted'

const open = ref(false)
const root = ref<HTMLElement>()

const activeFilterNames = computed(() => {
  const on: string[] = []
  if (view.value === 'archived') on.push(t('Archived', 'Archivadas'))
  if (view.value === 'snoozed') on.push(t('Snoozed', 'Pospuestas'))
  if (view.value === 'active' && tab.value === 'unassigned') on.push(t('Unassigned', 'Sin asignar'))
  if (replyFilter.value === 'awaiting_patient') on.push(t('Awaiting patient', 'Esperan al paciente'))
  if (props.hasGrowth && view.value !== 'archived' && sourceFilter.value === 'patients') on.push(t('Patients', 'Pacientes'))
  if (props.hasGrowth && view.value !== 'archived' && sourceFilter.value === 'leads') on.push(t('Leads', 'Leads'))
  if (unreadOnly.value) on.push(t('Unread', 'No leídas'))
  if (view.value === 'active' && expiringOnly.value) on.push(t('Expiring', 'Por caducar'))
  if (labelFilter.value) on.push(props.labels.find((l) => l.id === labelFilter.value)?.name ?? t('Label', 'Etiqueta'))
  if (aiFilter.value === 'ai_handling') on.push(t('AI handling', 'IA gestionando'))
  if (aiFilter.value === 'needs_human') on.push(t('Needs a person', 'Necesita una persona'))
  if (aiFilter.value === 'draft_ready') on.push(t('Draft ready', 'Borrador listo'))
  return on
})
const label = computed(() => {
  const on = activeFilterNames.value
  return on.length ? `${t('Filters, archived and snoozed', 'Filtros, archivadas y pospuestas')}: ${on.join(', ')}` : t('Filters, archived and snoozed', 'Filtros, archivadas y pospuestas')
})
function toggleOnly(key: string) {
  if (key === 'unread') unreadOnly.value = !unreadOnly.value
  else if (key === 'expiring') expiringOnly.value = !expiringOnly.value
  else if (key === 'awaiting') replyFilter.value = replyFilter.value === 'awaiting_patient' ? 'all' : 'awaiting_patient'
  else if (key === 'unassigned') tab.value = tab.value === 'unassigned' ? 'all' : 'unassigned'
}
function clearFilters() {
  view.value = 'active'
  tab.value = 'all'
  if (replyFilter.value === 'awaiting_patient') replyFilter.value = 'all'
  sourceFilter.value = 'all'
  unreadOnly.value = false
  expiringOnly.value = false
  labelFilter.value = null
  aiFilter.value = 'all'
}
function startSelecting() {
  open.value = false
  emit('select')
}

function closeOnPick(e: MouseEvent) {
  if ((e.target as HTMLElement | null)?.closest('[role^="menuitem"]')) open.value = false
}
function onDocClick(e: MouseEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false
}
onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div ref="root" class="relative shrink-0">
    <button
      type="button"
      data-cy="inbox-filters"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-label="label"
      :data-tip="open ? undefined : label"
      class="flex h-9 touch:h-11 min-w-9 touch:min-w-11 items-center justify-center gap-1 rounded-ctl px-2 text-[12.5px] outline-none focus-visible:shadow-focus"
      :class="activeFilterNames.length ? 'bg-chip-bg text-ink-900' : 'text-ink-600 hover:bg-surface-subtle hover:text-ink-900'"
      @click="open = !open"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3h11L9.2 8.2v4.3l-2.4 1V8.2z" /></svg>
      <span v-if="activeFilterNames.length" class="tabular-nums" data-cy="inbox-filters-count">{{ activeFilterNames.length }}</span>
    </button>
    <div v-if="open" role="menu" :aria-label="t('Filters', 'Filtros')" class="absolute right-0 top-[calc(100%+4px)] z-30 max-h-[70vh] w-72 overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-popover" data-cy="inbox-filters-menu" @click="closeOnPick">
      <p :class="menuHeading">{{ t('Show', 'Mostrar') }}</p>
      <button
        v-for="v in [
          { key: 'active', label: t('Active conversations', 'Conversaciones activas'), cy: 'inbox-view-active' },
          { key: 'archived', label: t('My archived conversations', 'Mis archivadas'), cy: 'inbox-archived-toggle' },
          { key: 'snoozed', label: t('What I snoozed', 'Mis pospuestas'), cy: 'inbox-snoozed-toggle' },
        ]"
        :key="v.key"
        type="button"
        role="menuitemradio"
        :aria-checked="view === v.key"
        :data-cy="v.cy"
        :class="menuRow"
        @click="view = v.key as 'active' | 'archived' | 'snoozed'"
      >
        <span class="flex-1">{{ v.label }}</span>
        <svg v-if="view === v.key" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <p :class="menuHeading" class="mt-1 border-t border-line-divider pt-2.5">{{ t('Only', 'Solo') }}</p>
      <button
        v-for="f in [
          { key: 'unread', label: t('Unread', 'No leídas'), on: unreadOnly, count: counts.unread, cy: 'inbox-filter-unread', show: true, title: undefined },
          { key: 'expiring', label: t('Expiring', 'Por caducar'), on: expiringOnly, count: counts.expiring, cy: 'inbox-filter-expiring', show: view === 'active', title: t('They wrote last, and the 24-hour window for a free reply closes within 6 hours. Thank-yous and confirmations are left out.', 'Escribió el último y las 24 horas para responder libremente se cierran en menos de 6 horas. No cuenta agradecimientos ni confirmaciones.') },
          { key: 'awaiting', label: t('Awaiting patient', 'Esperan al paciente'), on: replyFilter === 'awaiting_patient', count: null, cy: 'inbox-filter-awaiting', show: true, title: undefined },
          { key: 'unassigned', label: t('Unassigned', 'Sin asignar'), on: tab === 'unassigned', count: counts.unassigned, cy: 'inbox-filter-unassigned', show: view === 'active', title: undefined },
        ].filter((f) => f.show)"
        :key="f.key"
        type="button"
        role="menuitemcheckbox"
        :aria-checked="f.on"
        :data-cy="f.cy"
        :title="f.title"
        :class="menuRow"
        @click="toggleOnly(f.key)"
      >
        <span class="flex-1">{{ f.label }}</span>
        <span v-if="f.count" class="tabular-nums text-[12px] text-ink-muted">{{ f.count }}</span>
        <svg v-if="f.on" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <!-- Only where both kinds exist: leads are Growth's. -->
      <template v-if="hasGrowth && view !== 'archived'">
        <button
          v-for="f in [
            { key: 'patients', label: t('Patients', 'Pacientes'), count: counts.patientUnread, test: 'filter-patients-only' },
            { key: 'leads', label: t('Leads', 'Leads'), count: counts.leadUnread, test: 'filter-leads-only' },
          ]"
          :key="f.key"
          type="button"
          role="menuitemcheckbox"
          :aria-checked="sourceFilter === f.key"
          :data-test="f.test"
          :class="menuRow"
          @click="sourceFilter = sourceFilter === f.key ? 'all' : (f.key as 'patients' | 'leads')"
        >
          <span class="flex-1">{{ f.label }}</span>
          <span v-if="f.count > 0" class="tabular-nums text-[12px] text-ink-muted">{{ f.count }}</span>
          <svg v-if="sourceFilter === f.key" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      </template>
      <!-- Growth only. Without the tier there are no AI-handled
      conversations, so these would filter a list of nothing. -->
      <template v-if="hasGrowth">
        <p :class="menuHeading" class="mt-1 border-t border-line-divider pt-2.5">{{ t('AI receptionist', 'Recepcionista IA') }}</p>
        <button
          v-for="f in [
            { key: 'draft_ready', label: t('Draft ready', 'Borrador listo'), count: counts.draftReady, test: 'filter-draft-ready' },
            { key: 'needs_human', label: t('Needs a person', 'Necesita una persona'), count: counts.needsHuman, test: 'filter-needs-human' },
            { key: 'ai_handling', label: t('AI handling', 'IA gestionando'), count: counts.aiHandling, test: 'filter-ai-handling' },
          ]"
          :key="f.key"
          type="button"
          role="menuitemcheckbox"
          :aria-checked="aiFilter === f.key"
          :data-test="f.test"
          :class="menuRow"
          @click="aiFilter = aiFilter === f.key ? 'all' : (f.key as 'ai_handling' | 'needs_human' | 'draft_ready')"
        >
          <span class="flex-1">{{ f.label }}</span>
          <span v-if="f.count > 0" class="tabular-nums text-[12px] text-ink-muted">{{ f.count }}</span>
          <svg v-if="aiFilter === f.key" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      </template>
      <template v-if="labels.length">
        <p :class="menuHeading" class="mt-1 border-t border-line-divider pt-2.5">{{ t('Label', 'Etiqueta') }}</p>
        <button
          v-for="l in labels"
          :key="l.id"
          type="button"
          role="menuitemradio"
          :aria-checked="labelFilter === l.id"
          data-cy="inbox-filter-label"
          :class="menuRow"
          @click="labelFilter = labelFilter === l.id ? null : l.id"
        >
          <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: l.color }" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate">{{ l.name }}</span>
          <svg v-if="labelFilter === l.id" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      </template>
      <div class="mt-1 flex items-center gap-2 border-t border-line-divider px-1 pt-1.5">
        <button type="button" data-cy="inbox-select" class="flex min-h-9 touch:min-h-11 flex-1 items-center rounded-ctlSm px-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="startSelecting">
          {{ t('Select several', 'Seleccionar varias') }}
        </button>
        <button v-if="activeFilterNames.length" type="button" data-cy="inbox-filters-clear" class="min-h-9 touch:min-h-11 shrink-0 px-1.5 text-[13px] text-ink-900 underline decoration-line-controlHover underline-offset-[3px]" @click="clearFilters">
          {{ t('Clear filters', 'Quitar filtros') }}
        </button>
      </div>
    </div>
  </div>
</template>
