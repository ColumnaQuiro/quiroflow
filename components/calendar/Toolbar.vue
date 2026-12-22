<script setup lang="ts">
// The calendar's toolbar on tablets and computers: one 48px row. The date
// (which opens a mini month), the view, the clinic, whose agenda, then the
// day's cash and "Today" panels, the settings and the less-used actions
// behind icons. Phones have their own header in pages/calendar.vue.
//
// It used to be a header, a row of practitioner tabs and a row of counts --
// about 150px over the grid, and a 238px column beside it. The counts are in
// the strip under the grid now; the column's contents are in the popovers
// here and the "Today" drawer.
//
// It owns only which popover is open. Everything it shows comes from the
// page, and everything it does goes back as an event.

type ViewKey = 'day' | 'workweek' | 'week' | 'month'
/** What the view menu offers: a month is no longer one of them. */
type ViewOption = Exclude<ViewKey, 'month'>

const props = defineProps<{
  rangeLabel: string
  /** Where it is short of room (below xl): "vie, 30 oct" for a day. */
  rangeLabelShort: string
  rangeIncludesToday: boolean
  isTodayShown: boolean
  anchorDate: Date
  viewMode: ViewKey
  viewOptions: { key: ViewOption; label: string }[]
  viewButtonLabel: string
  listMode: boolean
  /** The «Clínica» menu: an account with several clinics, to someone who reaches several. */
  clinicMenu: boolean
  clinics: { id: string; name: string }[]
  currentClinicId: string | null
  allClinicsOn: boolean
  clinicButtonLabel: string
  /** Whose agenda: not on a phone. */
  practitionerPicker: boolean
  referenceLoaded: boolean
  members: { id: string; full_name: string; color: string | null }[]
  labels: Map<string, string>
  allValue: string
  unassignedValue: string
  readOnly: boolean
  /** May handle money: the cash panel and the cash shift. */
  canCash: boolean
  /** The cash panel's icon is offered here. */
  cashToggle: boolean
  cashOpen: boolean
  cashLabel: string
  /** Something in the cash close wants looking at. */
  cashDot: boolean
  todayOpen: boolean
  todayLabel: string
  settingsOpen: boolean
  /** What the print icon prints ("Imprimir el día"), or null where there is nothing to print (a month). */
  printLabel: string | null
}>()
const emit = defineEmits<{
  step: [dir: -1 | 1]
  today: []
  'pick-date': [date: Date]
  'pick-view': [view: ViewOption]
  'pick-list-mode': [on: boolean]
  'pick-clinic': [id: string | null]
  'toggle-cash': []
  'toggle-today': []
  'open-settings': []
  print: []
  'block-time': []
  absence: []
  'new-class': []
  'cash-shift': []
}>()
const practitioner = defineModel<string>('practitioner', { required: true })

const t = useT()
const { wide: calendarWide, toggleWide: toggleCalendarWide } = useCalendarWide()

// The popovers (the mini month, the view, the clinic, the less-used
// actions). One open at a time; a press anywhere outside the one that is
// open, or Escape, closes it. A press rather than an overlay, so the grid
// underneath stays usable with a popover open.
type CalendarPop = 'date' | 'view' | 'clinic' | 'more'
const openPop = ref<CalendarPop | null>(null)
function togglePop(pop: CalendarPop) {
  openPop.value = openPop.value === pop ? null : pop
}
function fromToolbarMenu(action: () => void) {
  openPop.value = null
  action()
}
function pickView(key: ViewOption) {
  fromToolbarMenu(() => emit('pick-view', key))
}
function pickListMode(on: boolean) {
  fromToolbarMenu(() => emit('pick-list-mode', on))
}
function pickCalendarClinic(id: string | null) {
  fromToolbarMenu(() => emit('pick-clinic', id))
}
function onPopPointer(e: PointerEvent) {
  const target = e.target as Element | null
  if (openPop.value && !target?.closest?.(`[data-pop="${openPop.value}"]`)) openPop.value = null
}
function onPopKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && openPop.value) openPop.value = null
}
onMounted(() => {
  document.addEventListener('pointerdown', onPopPointer, true)
  document.addEventListener('keydown', onPopKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPopPointer, true)
  document.removeEventListener('keydown', onPopKey)
})

const clinicChecked = (id: string) => !props.allClinicsOn && props.currentClinicId === id
</script>

<template>
  <header class="hidden h-12 shrink-0 items-center gap-2 border-b border-line bg-surface px-4 md:flex lg:px-5 xl:gap-3 touch:h-[60px]" data-cy="calendar-toolbar">
    <!-- The arrows and "Today" come first, and never move. With the date
         in front of them, every change in its length ("23 nov – 27 nov",
         then "30 nov – 4 dic") slid them sideways under the pointer, so
         the next press of ‹ missed. "Today" is always there, greyed while
         today is on screen, instead of appearing and pushing the rest of
         the row along; the date follows in a slot of fixed width for the
         same reason. -->
    <button
      type="button"
      data-cy="calendar-wide"
      :aria-pressed="calendarWide"
      :aria-label="t('Expand calendar', 'Ampliar calendario')"
      :title="calendarWide ? t('Back to the full menu', 'Volver al menú completo') : t('Expand the calendar: fold the menu', 'Ampliar el calendario: plegar el menú')"
      class="hidden h-8 shrink-0 items-center gap-1.5 rounded-ctl border px-2 text-[12.5px] font-normal lg:flex touch:h-11"
      :class="calendarWide ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'"
      @click="toggleCalendarWide"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M6 2.5v11" /><path :d="calendarWide ? 'M10.5 6.5L9 8l1.5 1.5' : 'M9 6.5L10.5 8L9 9.5'" /></svg>
      <span class="hidden 2xl:inline">{{ calendarWide ? t('Full menu', 'Menú completo') : t('Expand', 'Ampliar') }}</span>
    </button>

    <div class="relative flex shrink-0 items-center gap-0.5" data-pop="date">
      <button type="button" data-cy="calendar-prev" :aria-label="t('Previous', 'Anterior')" class="flex h-8 w-8 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11" @click="emit('step', -1)">
        <svg width="7" height="11" viewBox="0 0 7 11" fill="none" aria-hidden="true"><path d="M6 1L1 5.5L6 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <button type="button" data-cy="calendar-next" :aria-label="t('Next', 'Siguiente')" class="flex h-8 w-8 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11" @click="emit('step', 1)">
        <svg width="7" height="11" viewBox="0 0 7 11" fill="none" aria-hidden="true"><path d="M1 1L6 5.5L1 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <button
        type="button"
        data-cy="calendar-today"
        :disabled="rangeIncludesToday"
        class="h-8 rounded-ctlSm px-2.5 text-[12.5px] font-normal text-ink-600 enabled:hover:bg-surface-subtle enabled:hover:text-ink-900 disabled:cursor-default disabled:text-ink-faint touch:h-11"
        @click="emit('today')"
      >
        {{ t('Today', 'Hoy') }}
      </button>
      <button
        type="button"
        data-cy="calendar-date-picker"
        :aria-expanded="openPop === 'date'"
        :aria-label="t(`Pick a date: ${rangeLabel}`, `Elegir fecha: ${rangeLabel}`)"
        class="ml-1.5 flex h-8 min-w-[10.5rem] items-center gap-1.5 rounded-ctl px-1.5 text-[18px] font-semibold tabular-nums tracking-tightTitle text-ink-900 hover:bg-surface-subtle 2xl:min-w-[15rem] touch:h-11"
        :class="openPop === 'date' ? 'bg-surface-subtle' : ''"
        @click="togglePop('date')"
      >
        <span class="hidden whitespace-nowrap first-letter:uppercase xl:inline">{{ rangeLabel }}</span>
        <span class="whitespace-nowrap first-letter:uppercase xl:hidden">{{ rangeLabelShort }}</span>
        <span v-if="viewMode === 'day' && isTodayShown" class="rounded-pill bg-brand-tint px-[7px] py-[3px] text-[11px] font-normal leading-none tracking-normal text-brand-text">{{ t('Today', 'Hoy') }}</span>
        <svg width="10" height="7" viewBox="0 0 11 7" fill="none" class="text-ink-faint" aria-hidden="true"><path d="M1 1L5.5 6L10 1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <div v-if="openPop === 'date'" class="absolute left-0 top-[calc(100%+6px)] z-40 w-[252px] rounded-card border border-line bg-surface p-3 shadow-popover">
        <CalendarMiniMonth :selected="anchorDate" @pick="(d: Date) => fromToolbarMenu(() => emit('pick-date', d))" />
      </div>
    </div>

    <!-- The view and "Calendario | Lista" in one menu (canvas C, 6 Dec
         2026): the button says what is on screen ("Semana", "Semana ·
         Lista"), the menu holds both choices. A month has no list. -->
    <div class="relative shrink-0" data-pop="view">
      <button
        type="button"
        data-cy="calendar-view"
        :data-view="viewMode"
        aria-haspopup="menu"
        :aria-expanded="openPop === 'view'"
        :aria-label="t(`View: ${viewButtonLabel}`, `Vista: ${viewButtonLabel}`)"
        class="flex h-8 items-center gap-2 whitespace-nowrap rounded-ctl pl-3 pr-2.5 text-[12.5px] font-normal touch:h-11"
        :class="openPop === 'view' ? 'bg-brand-tint text-brand-text' : 'text-ink-700 hover:bg-surface-subtle hover:text-ink-900'"
        @click="togglePop('view')"
      >
        {{ viewButtonLabel }}
        <svg width="9" height="6" viewBox="0 0 11 7" fill="none" class="text-ink-muted" aria-hidden="true"><path d="M1 1L5.5 6L10 1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <div v-if="openPop === 'view'" role="menu" class="absolute left-0 top-[calc(100%+6px)] z-40 w-52 rounded-card border border-line bg-surface py-1 shadow-popover" data-cy="calendar-view-menu">
        <button
          v-for="v in viewOptions"
          :key="v.key"
          type="button"
          role="menuitemradio"
          :aria-checked="viewMode === v.key"
          :data-cy="`calendar-view-${v.key}`"
          class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] hover:bg-surface-subtle touch:h-11"
          :class="viewMode === v.key ? 'font-semibold text-brand-text' : 'text-ink-900'"
          @click="pickView(v.key)"
        >
          <span class="w-3.5 shrink-0" aria-hidden="true">{{ viewMode === v.key ? '✓' : '' }}</span>{{ v.label }}
        </button>
        <template v-if="viewMode !== 'month'">
          <div class="my-1 h-px bg-line-divider" />
          <button
            v-for="v in ([[false, t('Calendar', 'Calendario')], [true, t('List', 'Lista')]] as const)"
            :key="String(v[0])"
            type="button"
            role="menuitemradio"
            :aria-checked="listMode === v[0]"
            :data-cy="v[0] ? 'calendar-show-list' : 'calendar-show-grid'"
            class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] hover:bg-surface-subtle touch:h-11"
            :class="listMode === v[0] ? 'font-semibold text-brand-text' : 'text-ink-900'"
            @click="pickListMode(v[0])"
          >
            <span class="w-3.5 shrink-0" aria-hidden="true">{{ listMode === v[0] ? '✓' : '' }}</span>{{ v[1] }}
          </button>
        </template>
      </div>
    </div>

    <!-- «Clínica» (canvas NNCbALrp…, option A, 11 Dec 2026): the clinic
         on screen, or «Todas las clínicas» last. Only for an account with
         several clinics, to someone who reaches several of them. -->
    <div v-if="clinicMenu" class="relative shrink-0" data-pop="clinic">
      <button
        type="button"
        data-cy="calendar-clinic"
        :data-all="allClinicsOn || undefined"
        aria-haspopup="menu"
        :aria-expanded="openPop === 'clinic'"
        :aria-label="t(`Clinic: ${clinicButtonLabel}`, `Clínica: ${clinicButtonLabel}`)"
        class="flex h-8 max-w-[220px] items-center gap-2 whitespace-nowrap rounded-ctl pl-3 pr-2.5 text-[12.5px] font-normal touch:h-11"
        :class="openPop === 'clinic' ? 'bg-brand-tint text-brand-text' : 'text-ink-700 hover:bg-surface-subtle hover:text-ink-900'"
        @click="togglePop('clinic')"
      >
        <span class="truncate">{{ clinicButtonLabel }}</span>
        <svg width="9" height="6" viewBox="0 0 11 7" fill="none" class="shrink-0 text-ink-muted" aria-hidden="true"><path d="M1 1L5.5 6L10 1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <div v-if="openPop === 'clinic'" role="menu" class="absolute left-0 top-[calc(100%+6px)] z-40 w-64 rounded-card border border-line bg-surface py-1 shadow-popover" data-cy="calendar-clinic-menu">
        <button
          v-for="c in clinics"
          :key="c.id"
          type="button"
          role="menuitemradio"
          :aria-checked="clinicChecked(c.id)"
          data-cy="calendar-clinic-option"
          :data-clinic-id="c.id"
          class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] hover:bg-surface-subtle touch:h-11"
          :class="clinicChecked(c.id) ? 'font-semibold text-brand-text' : 'text-ink-900'"
          @click="pickCalendarClinic(c.id)"
        >
          <span class="w-3.5 shrink-0" aria-hidden="true">{{ clinicChecked(c.id) ? '✓' : '' }}</span><span class="truncate">{{ c.name }}</span>
        </button>
        <div class="my-1 h-px bg-line-divider" />
        <button
          type="button"
          role="menuitemradio"
          :aria-checked="allClinicsOn"
          data-cy="calendar-clinic-all"
          class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] hover:bg-surface-subtle touch:h-11"
          :class="allClinicsOn ? 'font-semibold text-brand-text' : 'text-ink-900'"
          @click="pickCalendarClinic(null)"
        >
          <span class="w-3.5 shrink-0" aria-hidden="true">{{ allClinicsOn ? '✓' : '' }}</span>{{ t('All clinics', 'Todas las clínicas') }}
        </button>
        <p v-if="viewMode !== 'day' || listMode" class="px-3.5 pb-2 pt-0.5 text-[12px] leading-[17px] text-ink-muted">{{ t('All clinics opens the day view.', 'Todas las clínicas abre la vista de día.') }}</p>
      </div>
    </div>

    <!-- Whose agenda: the whole clinic, one practitioner, or the visits
         with nobody. A drop-down, so any number of practitioners fits
         (CalendarPractitionerPicker). -->
    <template v-if="practitionerPicker">
      <div v-if="!referenceLoaded" data-cy="practitioner-tabs-loading" class="flex min-w-0 items-center overflow-hidden" aria-busy="true">
        <UiSkeleton class="h-8 w-40 shrink-0 rounded-ctl" />
      </div>
      <CalendarPractitionerPicker
        v-else-if="members.length > 0"
        v-model="practitioner"
        :members="members"
        :labels="labels"
        :all-value="allValue"
        :unassigned-value="unassignedValue"
      />
    </template>

    <span class="grow" />

    <span v-if="readOnly" class="inline-flex h-7 shrink-0 items-center rounded-ctl bg-chip-bg px-3 text-[12.5px] font-normal text-chip-text" data-cy="calendar-read-only">{{ t('Read-only', 'Solo lectura') }}</span>

    <span class="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden="true" />

    <!-- Two icons share the right edge, one panel at a time (canvas
         BTohGB4f, 8 Dec 2026): the cash close, and the "Today" drawer.
         Their tooltips (plugins/tooltip.client.ts) carry what the
         buttons used to spell out. -->
    <button
      v-if="cashToggle"
      type="button"
      data-cy="calendar-cash-toggle"
      :aria-expanded="cashOpen"
      :aria-label="cashLabel"
      :title="cashLabel"
      class="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl border touch:h-11 touch:w-11"
      :class="cashOpen ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'"
      @click="emit('toggle-cash')"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></svg>
      <span v-if="cashDot" class="absolute right-1 top-1 h-[7px] w-[7px] rounded-full border-[1.5px] border-surface bg-warning-accent" data-cy="calendar-cash-dot" aria-hidden="true" />
    </button>
    <button
      type="button"
      data-cy="calendar-today-toggle"
      aria-controls="calendar-today"
      :aria-expanded="todayOpen"
      :aria-label="todayLabel"
      :title="todayLabel"
      class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl border touch:h-11 touch:w-11"
      :class="todayOpen ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'"
      @click="emit('toggle-today')"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></svg>
    </button>

    <!-- Print what is on screen (canvas XtMqJBHB, 21 Dec 2026): the day as
         a sheet per practitioner, the week as one sheet. An icon like its
         neighbours, borderless until hovered. -->
    <button
      v-if="printLabel"
      type="button"
      data-cy="calendar-print-button"
      :aria-label="printLabel"
      :title="printLabel"
      class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl border border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11"
      @click="fromToolbarMenu(() => emit('print'))"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 9V4h10v5" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M7 14h10v6H7z" /></svg>
    </button>

    <button
      type="button"
      data-cy="calendar-display"
      :aria-expanded="settingsOpen"
      aria-haspopup="dialog"
      :aria-label="t('Calendar settings', 'Ajustes del calendario')"
      :title="t('Calendar settings', 'Ajustes del calendario')"
      class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl border touch:h-11 touch:w-11"
      :class="settingsOpen ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'"
      @click="fromToolbarMenu(() => emit('open-settings'))"
    >
      <!-- The same drawing as the sidebar's "Ajustes" (utils/navIcons.ts). -->
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="SETTINGS_ICON_PATH" /></svg>
    </button>

    <div v-if="!readOnly || canCash" class="relative shrink-0" data-pop="more">
      <button
        type="button"
        data-cy="calendar-more"
        aria-haspopup="menu"
        :aria-expanded="openPop === 'more'"
        :aria-label="t('More actions', 'Más acciones')"
        :title="t('More actions', 'Más acciones')"
        class="flex h-8 w-8 items-center justify-center rounded-ctl border touch:h-11 touch:w-11"
        :class="openPop === 'more' ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'"
        @click="togglePop('more')"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="13" cy="8" r="1.3" /></svg>
      </button>
      <div v-if="openPop === 'more'" role="menu" class="absolute right-0 top-[calc(100%+6px)] z-40 w-60 rounded-card border border-line bg-surface py-1 shadow-popover" data-cy="calendar-more-menu">
        <template v-if="!readOnly">
          <button type="button" role="menuitem" data-cy="block-time-open" class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11" @click="fromToolbarMenu(() => emit('block-time'))">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" class="text-ink-faint" aria-hidden="true"><circle cx="8" cy="8" r="5.5" /><path d="M4.2 11.8l7.6-7.6" /></svg>
            {{ t('Block time', 'Bloquear horario') }}
          </button>
          <button type="button" role="menuitem" data-cy="absence-open" class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11" @click="fromToolbarMenu(() => emit('absence'))">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" class="text-ink-faint" aria-hidden="true"><circle cx="8" cy="5.5" r="2.7" /><path d="M2.8 14c.6-2.6 2.6-4 5.2-4s4.6 1.4 5.2 4" /></svg>
            {{ t('Unplanned absence', 'Ausencia imprevista') }}
          </button>
          <button type="button" role="menuitem" data-cy="new-class-open" class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11" @click="fromToolbarMenu(() => emit('new-class'))">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" class="text-ink-faint" aria-hidden="true"><circle cx="5.6" cy="6" r="2.2" /><circle cx="11.2" cy="6.6" r="1.7" /><path d="M1.8 13c.4-2 1.8-3.2 3.8-3.2S9 11 9.4 13M10.6 10.2c1.8 0 3 .9 3.5 2.6" /></svg>
            {{ t('New group session', 'Nueva sesión en grupo') }}
          </button>
        </template>
        <div v-if="!readOnly && canCash" class="my-1 h-px bg-line-divider" />
        <button v-if="canCash" type="button" role="menuitem" data-cy="cash-shift-open" class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11" @click="fromToolbarMenu(() => emit('cash-shift'))">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" class="text-ink-faint" aria-hidden="true"><rect x="1.8" y="4" width="12.4" height="8" rx="1.6" /><circle cx="8" cy="8" r="1.7" /></svg>
          {{ t('Cash shift', 'Turno de caja') }}
        </button>
      </div>
    </div>

    <!-- No "+ Nueva cita" here since 5 Dec 2026: the top bar's "+" is on
         every screen, this one included, and its "Nueva cita" opens this
         calendar's panel in place (useNewAppointmentHandler in the page). -->
  </header>
</template>
