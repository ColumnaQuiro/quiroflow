<script setup lang="ts">
import type { GrowthLead, GrowthLeadColumn } from '~/composables/useGrowthLeads'
import { GROWTH_DIRECT_CHANNEL } from '~/utils/growthDashboard'

const t = useT()
const route = useRoute()
const { showToast } = useToast()
const { can } = usePermission()
const { hasGrowth, resolved } = useGrowthTier()
const { columns, summary, loading, error, moveLead, reload, search: searchLeads, expand, showAll, period, customFrom, customTo, channel, channels } = useGrowthLeads()
const { lead: openLead, loading: leadLoading, loadLead, refreshLead, close: closeLead } = useGrowthLeadDetail()

// "See leads" (leads_access), or "Communication and Growth", which includes
// it -- the same pair the lead routes accept (server/utils/requireGrowth.ts).
const allowed = computed(() => can('leads_access') || can('communication_config'))

// ?lead=<id> opens that lead's drawer -- how Automations > Executions links
// from a run to the person it was for.
onMounted(() => {
  const id = route.query.lead
  if (typeof id === 'string' && id) loadLead(id)
})

// ?state=empty and ?state=loading render artboards 1j and 1k against the same
// page rather than as separate routes, so the three states cannot drift apart
// and the empty state is reachable without emptying an account.
const forcedState = computed(() => route.query.state)
// Not while searching: a search that finds nobody is not an empty pipeline,
// and the empty state would replace the very box being typed in.
// Nor while the period or channel narrows it: an empty month is not an
// account with no leads, and the empty state would hide the dropdowns.
const narrowed = computed(() => period.value !== '30' || !!channel.value)
const showEmpty = computed(() => forcedState.value === 'empty' || (!loading.value && !search.value.trim() && !narrowed.value && columns.value.every((c) => !c.cards.length)))
const showLoading = computed(() => forcedState.value === 'loading' || !resolved.value || loading.value)

const search = ref('')
const view = ref<'board' | 'table'>('board')

// When the leads on the board arrived, and from where (canvas
// MxDXfys64T6RGM8rmFAVMe): 30 days unless changed. Both narrow the column
// totals and values too -- they say which pipeline is on screen.
const PERIODS = computed(() => [
  { value: '7', label: t('Last 7 days', 'Últimos 7 días') },
  { value: '30', label: t('Last 30 days', 'Últimos 30 días') },
  { value: '90', label: t('Last 90 days', 'Últimos 90 días') },
  { value: 'month', label: t('This month', 'Este mes') },
  { value: 'custom', label: t('Custom range', 'A medida') },
])
const periodModel = computed({ get: () => period.value as string, set: (v: string) => (period.value = v as typeof period.value) })
const CHANNELS = computed(() => [
  { value: '', label: t('All channels', 'Todos los canales') },
  ...channels.value.map((c) => ({ value: c, label: c === GROWTH_DIRECT_CHANNEL ? t('Direct', 'Directo') : c })),
])

// Searched on the server, across every lead. It used to filter the cards the
// board had drawn -- 25 a stage -- so anyone further down a busy stage could
// not be found at all, and the box promised phone and email while matching
// names only. Counts and values stay the stage's: see the endpoint.
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, (term) => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => searchLeads(term), 250)
})
const searching = computed(() => search.value.trim().length > 0)
const nothingFound = computed(() => searching.value && !loading.value && columns.value.every((c) => !c.found))

// The table is a list: every lead, not 25 a stage.
watch(view, (v) => showAll(v === 'table'))

const visibleColumns = computed<GrowthLeadColumn[]>(() => columns.value)

const draggingId = ref<string | null>(null)
const dropTargetKey = ref<string | null>(null)

function onDragStart(lead: GrowthLead) {
  draggingId.value = lead.id
}
function onDragEnd() {
  draggingId.value = null
  dropTargetKey.value = null
}
function onDragEnter(key: string) {
  if (draggingId.value) dropTargetKey.value = key
}
function onDrop(key: string) {
  if (draggingId.value) moveLead(draggingId.value, key)
  onDragEnd()
}

function onOpen(lead: GrowthLead) {
  loadLead(lead.id)
}

// Converting links a patient, and the lead catches up with any appointment
// that patient already has -- it can move a column, so the board behind the
// drawer may now be wrong. Reloaded rather than patched in place: conversion also
// changes the stage totals and the open-leads count in the header, and
// reproducing all of that here would be a second implementation of the
// grouping the API already does.
async function onConverted() {
  closeLead()
  await reload()
}

// An edit made in the drawer (the estimated value) changes the card and the
// column totals behind it, and the drawer's own figure.
async function onLeadChanged() {
  await Promise.all([reload(), refreshLead()])
}

// "Add lead". The new lead opens in the drawer, where the rest of it is filled.
const addOpen = ref(false)
async function onLeadCreated(id: string) {
  addOpen.value = false
  await reload()
  loadLead(id)
}

// ---- Below md: one stage at a time ----------------------------------------
// The board is seven 200px columns, and a phone showed one and a half of them
// with no hint of the rest; the table needs 640px. Below md the page is a
// strip of stages over full-width panes that snap as they are swiped, "All"
// first in place of the table. Not CSS-only (md:hidden on one, hidden md:flex
// on the other): both would be in the DOM, and every lead twice.
const isPhone = useMediaQuery('(max-width: 767px)')

const phoneSearchOpen = ref(false)
const phoneSearchInput = ref<HTMLInputElement | null>(null)
async function openPhoneSearch() {
  phoneSearchOpen.value = true
  await nextTick()
  phoneSearchInput.value?.focus()
}
function closePhoneSearch() {
  phoneSearchOpen.value = false
  search.value = ''
}

/** A stage's figure on its chip: what the search found in it, while searching. */
function stageCount(column: GrowthLeadColumn) {
  return searching.value ? (column.found ?? 0) : column.count
}
const allCount = computed(() => visibleColumns.value.reduce((n, c) => n + stageCount(c), 0))
const allRows = computed(() => visibleColumns.value.flatMap((c) => c.cards.map((lead) => ({ lead, stage: c.title, stageKey: c.key }))))
function paneTitle(key: string) {
  return key === 'all' ? t('All', 'Todos') : (visibleColumns.value.find((c) => c.key === key)?.title ?? key)
}
function paneCount(key: string) {
  if (key === 'all') return allCount.value
  const column = visibleColumns.value.find((c) => c.key === key)
  return column ? stageCount(column) : 0
}
const allHidden = computed(() => visibleColumns.value.some((c) => (c.hidden ?? 0) > 0))

// The pane on screen. The pager scrolls; this follows it, and a chip moves it.
const panes = computed(() => ['all', ...visibleColumns.value.map((c) => c.key)])
const activePane = ref('new')
const pager = ref<HTMLElement | null>(null)
const chipStrip = ref<HTMLElement | null>(null)
function showPane(key: string, smooth = true) {
  activePane.value = key
  const el = pager.value
  const index = panes.value.indexOf(key)
  if (el && index >= 0) el.scrollTo({ left: index * el.clientWidth, behavior: smooth ? smoothScroll() : 'auto' })
}
let paneFrame = 0
function onPagerScroll() {
  cancelAnimationFrame(paneFrame)
  paneFrame = requestAnimationFrame(() => {
    const el = pager.value
    if (!el || !el.clientWidth) return
    const key = panes.value[Math.round(el.scrollLeft / el.clientWidth)]
    if (key) activePane.value = key
  })
}
// The pager is drawn again after a load or a search: put it back on its pane.
watch(pager, (el) => {
  if (el) nextTick(() => showPane(activePane.value, false))
})
// And keep the active chip in sight as the panes are swiped.
watch(activePane, (key) => {
  chipStrip.value?.querySelector<HTMLElement>(`[data-pane="${key}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: smoothScroll() })
})

// Moving without dragging: the phone card's "Move", and the drawer's stage.
const moveTarget = ref<{ id: string; name: string; stageKey: string; fromDrawer: boolean } | null>(null)
const moveStages = computed(() => visibleColumns.value.map((c) => ({ key: c.key, title: c.title, count: c.count })))
function startMove(lead: GrowthLead, stageKey: string) {
  moveTarget.value = { id: lead.id, name: lead.name, stageKey, fromDrawer: false }
}
function startDrawerMove() {
  if (!openLead.value) return
  moveTarget.value = { id: openLead.value.id, name: openLead.value.name, stageKey: openLead.value.stageKey, fromDrawer: true }
}
async function onMovePicked(key: string) {
  const target = moveTarget.value
  moveTarget.value = null
  if (!target) return
  if (!target.fromDrawer) {
    // Optimistic, and put back on failure, exactly as a drag is.
    await moveLead(target.id, key)
    return
  }
  // From the drawer the lead may not be among the cards drawn (25 a stage),
  // which moveLead needs; so ask the server, then redraw both.
  try {
    await useStaffFetch(`/api/growth/leads/${target.id}`, { method: 'PATCH', body: { stage: key } })
    await onLeadChanged()
  } catch {
    showToast(t('Could not move that lead.', 'No se ha podido mover el lead.'), 'error')
  }
}
</script>

<template>
  <header v-if="isPhone" class="flex shrink-0 items-center gap-1.5 border-b border-line bg-surface py-2 pl-4 pr-2" data-test="leads-phone-header">
    <div class="min-w-0 flex-1">
      <h1 class="text-[18px] font-semibold tracking-tightTitle text-ink-900">{{ t('Leads', 'Leads') }}</h1>
      <p v-if="summary && !showEmpty && !showLoading" class="text-[12px] text-ink-muted2">
        {{ t(`${summary.openLeads} open`, `${summary.openLeads} abiertos`) }} · <span class="tabular-nums">{{ summary.estimatedValue }}</span>
      </p>
    </div>
    <template v-if="allowed && (!resolved || hasGrowth)">
      <button
        v-if="!showEmpty"
        type="button"
        class="flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl text-ink-600"
        :class="phoneSearchOpen ? 'bg-chip-bg2 text-ink-900' : ''"
        :aria-label="t('Search leads', 'Buscar leads')"
        :aria-pressed="phoneSearchOpen"
        data-test="leads-phone-search-toggle"
        @click="phoneSearchOpen ? closePhoneSearch() : openPhoneSearch()"
      >
        <svg width="16" height="16" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="6" r="4.2" /><path d="M9.2 9.2L12 12" /></svg>
      </button>
      <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle" :aria-label="t('Add lead', 'Añadir lead')" :data-tip="t('Add lead', 'Añadir lead')" data-test="leads-add" @click="addOpen = true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
      </button>
    </template>
  </header>

  <!-- The view, the filters and "Add lead" sit in the row above the board
  (canvas MxDXfys64T6RGM8rmFAVMe); the totals are on each column. -->
  <UiPageHeader v-else :title="t('Leads', 'Leads')" />

  <div class="flex flex-1 flex-col overflow-hidden">
    <GrowthPageNotice v-if="!allowed" kind="no-access" />

    <!-- Without the tier there is no pipeline to show, so this points at the
    upgrade screen rather than repeating it. -->
    <GrowthPageNotice v-else-if="resolved && !hasGrowth" kind="not-in-tier" :title="t('Leads are part of Growth.', 'Los leads forman parte de Growth.')" />

    <GrowthLeadsEmptyState v-else-if="showEmpty" />

    <template v-else-if="isPhone">
      <div class="shrink-0 border-b border-line bg-surface">
        <div v-if="phoneSearchOpen" class="flex items-center gap-1 pl-1 pr-4 pt-2">
          <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl text-ink-muted" :aria-label="t('Close search', 'Cerrar búsqueda')" @click="closePhoneSearch">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3L5 8l5 5" /></svg>
          </button>
          <label class="relative flex flex-1 items-center">
            <span class="sr-only">{{ t('Search leads', 'Buscar leads') }}</span>
            <input
              ref="phoneSearchInput"
              v-model="search"
              type="search"
              autocomplete="off"
              name="search"
              data-1p-ignore
              data-lpignore="true"
              :disabled="showLoading"
              data-test="leads-phone-search"
              class="h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[16px] text-ink-900 placeholder:text-[14px] placeholder:text-ink-faint focus:border-brand focus:outline-none disabled:opacity-60"
              :placeholder="t('Name, phone or email', 'Nombre, teléfono o email')"
            >
          </label>
        </div>
        <div class="flex flex-wrap items-center gap-0.5 px-3 pt-2">
          <UiPlainSelect v-model="periodModel" :label="t('Period', 'Periodo')" default-value="30" :options="PERIODS" data-test="leads-period" />
          <UiPlainSelect v-if="CHANNELS.length > 2 || channel" v-model="channel" :label="t('Channel', 'Canal')" :options="CHANNELS" data-test="leads-channel" />
        </div>
        <div v-if="period === 'custom'" class="flex items-center gap-2 px-4 pt-2 text-[13px] text-ink-muted">
          <input v-model="customFrom" type="date" :aria-label="t('From', 'Desde')" class="h-11 rounded-ctl border border-line-control bg-surface px-2 text-[14px] text-ink-900">
          <span aria-hidden="true">–</span>
          <input v-model="customTo" type="date" :aria-label="t('To', 'Hasta')" class="h-11 rounded-ctl border border-line-control bg-surface px-2 text-[14px] text-ink-900">
        </div>
        <div ref="chipStrip" role="tablist" :aria-label="t('Stages', 'Etapas')" class="flex gap-1.5 overflow-x-auto px-4 pb-2.5 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-test="leads-stage-strip">
          <button
            v-for="key in panes"
            :key="key"
            type="button"
            role="tab"
            :data-pane="key"
            :data-test="`leads-stage-${key}`"
            :aria-selected="activePane === key"
            class="flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-ctl border px-3 text-[13px]"
            :class="activePane === key ? 'border-transparent bg-chip-bg2 font-medium text-ink-900' : 'border-transparent bg-surface font-normal text-ink-500'"
            @click="showPane(key)"
          >
            {{ paneTitle(key) }}
            <span class="tabular-nums text-[11px] text-ink-muted">{{ paneCount(key) }}</span>
          </button>
        </div>
      </div>

      <div v-if="error" class="flex-1 overflow-y-auto">
        <GrowthPageNotice kind="error" :title="error" data-test="leads-error" @retry="reload" />
      </div>
      <div v-else-if="nothingFound" class="flex-1 overflow-y-auto">
        <UiEmptyState :title="t('No lead matches that name, phone or email.', 'Ningún lead coincide con ese nombre, teléfono o email.')" data-test="leads-no-match">
          <template #actions>
            <UiBtn @click="search = ''">{{ t('Clear search', 'Borrar búsqueda') }}</UiBtn>
          </template>
        </UiEmptyState>
      </div>
      <div v-else-if="showLoading" class="flex flex-1 flex-col gap-2 overflow-hidden p-4">
        <UiSkeleton v-for="n in 4" :key="n" class="h-[120px] w-full rounded-card" />
      </div>
      <div
        v-else
        ref="pager"
        class="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        data-test="leads-pager"
        @scroll.passive="onPagerScroll"
      >
        <section
          role="tabpanel"
          :aria-label="t('All leads', 'Todos los leads')"
          class="flex w-full shrink-0 snap-start snap-always flex-col overflow-y-auto px-4 pb-4"
          data-test="leads-pane-all"
        >
          <p class="py-2.5 text-[12px] text-ink-faint">{{ t(`${allCount} leads`, `${allCount} leads`) }}</p>
          <div v-if="allRows.length" class="border-t border-line-row bg-surface">
            <button
              v-for="row in allRows"
              :key="row.lead.id"
              type="button"
              class="flex min-h-16 w-full items-center gap-3 border-b border-line-row py-2.5 text-left"
              data-test="lead-row"
              @click="onOpen(row.lead)"
            >
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="break-words text-[14px] font-normal text-ink-900"><span class="pii">{{ row.lead.name }}</span></span>
                <span class="truncate text-[12px] text-ink-faint">{{ row.lead.source }} · {{ row.lead.timeInStage }}</span>
              </span>
              <span class="flex shrink-0 flex-col items-end gap-1">
                <UiPill :tone="row.stageKey === 'booked' || row.stageKey === 'converted' ? 'success' : row.stageKey === 'lost' ? 'danger' : 'neutral'">{{ row.stage }}</UiPill>
                <span class="tabular-nums text-[11.5px] text-ink-700">{{ row.lead.value }}</span>
              </span>
            </button>
          </div>
          <UiBtn v-if="allHidden" class="mt-3 self-center" data-test="leads-show-all" @click="showAll(true)">{{ t('Show every lead', 'Ver todos los leads') }}</UiBtn>
        </section>

        <section
          v-for="column in visibleColumns"
          :key="column.key"
          role="tabpanel"
          :aria-label="column.title"
          class="flex w-full shrink-0 snap-start snap-always flex-col gap-2 overflow-y-auto px-4 pb-4"
          :data-test="`leads-pane-${column.key}`"
        >
          <p class="flex justify-between pt-2.5 text-[12px] text-ink-faint">
            <span>{{ t(`${stageCount(column)} leads`, `${stageCount(column)} leads`) }}</span>
            <span class="tabular-nums">{{ column.value }}</span>
          </p>
          <div
            v-if="column.emptyTitle && !column.cards.length"
            class="flex flex-col gap-1 rounded-card border border-dashed border-line-control px-3 py-6 text-center"
          >
            <span class="text-[12.5px] font-normal text-ink-muted">{{ column.emptyTitle }}</span>
            <span class="text-[12px] text-ink-faint">{{ column.emptyDetail }}</span>
          </div>
          <p v-else-if="!column.cards.length" class="rounded-card border border-dashed border-line-control px-3 py-6 text-center text-[12.5px] text-ink-faint">
            {{ t('No leads in this stage.', 'No hay leads en esta etapa.') }}
          </p>
          <GrowthLeadPhoneCard
            v-for="lead in column.cards"
            :key="lead.id"
            :lead="lead"
            @open="onOpen(lead)"
            @move="startMove(lead, column.key)"
          />
          <UiBtn v-if="column.hidden" class="self-center" data-test="lead-column-more" @click="expand(column.key)">
            {{ t(`Show ${column.hidden} more`, `Ver ${column.hidden} más`) }}
          </UiBtn>
        </section>
      </div>
    </template>

    <template v-else>
      <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 bg-surface px-4 pt-4 sm:px-6 lg:px-10 lg:pt-7">
        <label class="relative block w-full sm:w-60">
          <span class="sr-only">{{ t('Search leads', 'Buscar leads') }}</span>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"><circle cx="6" cy="6" r="4.2" /><path d="M9.2 9.2L12 12" /></svg>
          <!-- Disabled until the board is real. The filter bar is server-
          rendered, so without this there is a window where the box accepts
          typing that goes nowhere: v-model is not bound yet, hydration then
          binds an empty ref, and the text the user entered is silently
          discarded. Cheaper to refuse the keystroke than to swallow it. -->
          <input
            v-model="search"
            type="search"
            autocomplete="off"
            name="search"
            data-1p-ignore
            data-lpignore="true"
            :disabled="showLoading"
            class="h-9 w-full rounded-ctl border border-line-control bg-surface pl-[34px] pr-3 text-[13px] text-ink-900 placeholder:text-ink-faint focus:border-ink-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 touch:h-11"
            :placeholder="t('Name, phone or email', 'Nombre, teléfono o email')"
          >
        </label>

        <div role="group" :aria-label="t('View', 'Vista')" class="flex gap-0.5">
          <button
            v-for="opt in (['board', 'table'] as const)"
            :key="opt"
            type="button"
            class="h-[30px] rounded-pill px-3 text-[13px] touch:h-11"
            :aria-pressed="view === opt"
            :class="view === opt ? 'bg-chip-bg2 font-medium text-ink-900' : 'font-normal text-ink-600 hover:text-ink-900'"
            @click="view = opt"
          >{{ opt === 'board' ? t('Board', 'Tablero') : t('Table', 'Tabla') }}</button>
        </div>

        <div class="ml-auto flex flex-wrap items-center gap-0.5">
          <template v-if="period === 'custom'">
            <input v-model="customFrom" type="date" :aria-label="t('From', 'Desde')" data-test="leads-from" class="h-8 rounded-ctl border border-line-control bg-surface px-2 text-[12.5px] text-ink-900 touch:h-11">
            <span class="px-1 text-ink-muted" aria-hidden="true">–</span>
            <input v-model="customTo" type="date" :aria-label="t('To', 'Hasta')" data-test="leads-to" class="mr-1 h-8 rounded-ctl border border-line-control bg-surface px-2 text-[12.5px] text-ink-900 touch:h-11">
          </template>
          <UiPlainSelect v-model="periodModel" :label="t('Period', 'Periodo')" default-value="30" :options="PERIODS" data-test="leads-period" />
          <UiPlainSelect v-if="CHANNELS.length > 2 || channel" v-model="channel" :label="t('Channel', 'Canal')" :options="CHANNELS" data-test="leads-channel" />
          <span class="mx-1.5 h-[18px] w-px bg-line" aria-hidden="true" />
          <button
            type="button"
            class="flex h-9 w-9 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11 touch:w-11"
            :aria-label="t('Add lead', 'Añadir lead')"
            :data-tip="t('Add lead', 'Añadir lead')"
            data-test="leads-add"
            @click="addOpen = true"
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" class="h-4 w-4"><path d="M8 3v10M3 8h10" /></svg>
          </button>
        </div>
      </div>

      <div v-if="error" class="flex-1 overflow-y-auto">
        <GrowthPageNotice kind="error" :title="error" data-test="leads-error" @retry="reload" />
      </div>

      <div v-else-if="nothingFound" class="flex-1 overflow-y-auto">
        <UiEmptyState :title="t('No lead matches that name, phone or email.', 'Ningún lead coincide con ese nombre, teléfono o email.')" data-test="leads-no-match">
          <template #icon>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-5.2-5.2M10.5 17a6.5 6.5 0 100-13 6.5 6.5 0 000 13z" />
            </svg>
          </template>
          <template #actions>
            <UiBtn @click="search = ''">{{ t('Clear search', 'Borrar búsqueda') }}</UiBtn>
          </template>
        </UiEmptyState>
      </div>

      <GrowthLeadsBoardSkeleton v-else-if="showLoading" class="pt-4" />

      <div v-else-if="view === 'board'" class="flex flex-1 gap-3.5 overflow-x-auto bg-surface px-4 pb-4 pt-5 sm:px-6 lg:px-10">
        <GrowthLeadColumn
          v-for="column in visibleColumns"
          :key="column.key"
          :column="column"
          :dragging-id="draggingId"
          :drop-target="dropTargetKey === column.key && draggingId !== null"
          @open="onOpen"
          @dragstart="onDragStart"
          @dragend="onDragEnd"
          @dragenter="onDragEnter(column.key)"
          @drop="onDrop(column.key)"
          @more="expand(column.key)"
        />
      </div>

      <!-- The board is the designed view; the toggle exists in the artboard so
      it is wired, and the table is the plain list behind it. -->
      <div v-else class="flex-1 overflow-auto bg-surface px-4 pb-4 pt-5 sm:px-6 lg:px-10">
        <table class="w-full min-w-[640px] border-collapse text-[13px]">
          <thead>
            <tr class="border-b border-line text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">
              <th class="px-2 pb-2 text-left font-normal">{{ t('Name', 'Nombre') }}</th>
              <th class="px-2 pb-2 text-left font-normal">{{ t('Stage', 'Etapa') }}</th>
              <th class="px-2 pb-2 text-left font-normal">{{ t('Source', 'Origen') }}</th>
              <th class="px-2 pb-2 text-left font-normal">{{ t('Time in stage', 'Tiempo en etapa') }}</th>
              <th class="px-2 pb-2 text-right font-normal">{{ t('Value', 'Valor') }}</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="column in visibleColumns" :key="column.key">
              <tr
                v-for="lead in column.cards"
                :key="lead.id"
                class="cursor-pointer border-b border-line-row text-ink-700 hover:bg-surface-subtle"
                @click="onOpen(lead)"
              >
                <td class="px-2 py-2 font-normal text-ink-900"><span class="pii">{{ lead.name }}</span></td>
                <td class="px-2 py-2">{{ column.title }}</td>
                <td class="px-2 py-2">{{ lead.source }}</td>
                <td class="px-2 py-2 text-ink-muted">{{ lead.timeInStage }}</td>
                <td class="px-2 py-2 text-right tabular-nums">{{ lead.value }}</td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </template>
  </div>

  <GrowthLeadDrawer v-if="openLead" :lead="openLead" @close="closeLead" @converted="onConverted" @changed="onLeadChanged" @move="startDrawerMove" />
  <!-- The drawer opens on click and fills in when the fetch lands, rather
  than the row staying inert until it does. -->
  <div v-else-if="leadLoading" class="fixed inset-0 z-50 flex justify-end" data-test="lead-drawer-loading">
    <div class="absolute inset-0 bg-scrim/20" @click="closeLead" />
    <aside class="relative flex h-full w-full max-w-[720px] flex-col gap-3 bg-surface p-5 shadow-drawer">
      <UiSkeleton class="h-9 w-48 rounded-ctl" />
      <UiSkeleton class="h-4 w-64 rounded-ctlSm" />
      <UiSkeleton class="mt-4 h-24 w-full rounded-card" />
      <UiSkeleton class="h-24 w-full rounded-card" />
    </aside>
  </div>

  <GrowthLeadMoveSheet
    v-if="moveTarget"
    :name="moveTarget.name"
    :current="moveTarget.stageKey"
    :stages="moveStages"
    @pick="onMovePicked"
    @close="moveTarget = null"
  />
  <GrowthAddLeadDialog v-if="addOpen" @close="addOpen = false" @created="onLeadCreated" />
</template>
