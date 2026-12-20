<script setup lang="ts">
// What can be done with the patients ticked on the list: a dark bar floating
// at the foot of the list while anything is ticked (canvas «Lista de
// pacientes · lujo y simplicidad», B, 19-20 Dec 2026). The everyday actions
// sit on it; the rarer ones, Export among them, behind its «···». Export
// left the page header on 20 Dec: Informes › Exportación de datos exports
// everyone, and this exports exactly who is ticked.
const props = defineProps<{
  count: number
  /** "All N that match" can be offered: the whole page is ticked and the filters match more. */
  matchingTotal: number | null
  busy: boolean
  can: {
    edit: boolean
    send: boolean
    type: boolean
    exercises: boolean
    inactivate: boolean
    activate: boolean
    removeFromList: boolean
  }
  exporting: boolean
  exportsBlocked: boolean
}>()
const emit = defineEmits<{
  selectAllMatching: []
  send: []
  addToList: []
  tags: []
  practitioner: []
  inactivate: []
  activate: []
  type: []
  exercises: []
  removeFromList: []
  export: []
  clear: []
}>()
const t = useT()
const { preference: lang } = useLang()
const locale = computed(() => uiLocaleTag(lang.value))

const moreOpen = ref(false)
const root = ref<HTMLElement | null>(null)
function onDocPointer(e: PointerEvent) {
  if (moreOpen.value && root.value && !root.value.contains(e.target as Node)) moreOpen.value = false
}
onMounted(() => document.addEventListener('pointerdown', onDocPointer))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointer))
function pick(fn: () => void) {
  moreOpen.value = false
  fn()
}

const countLabel = computed(() => (props.count === 1 ? t('1 selected', '1 seleccionado') : t(`${props.count} selected`, `${props.count} seleccionados`)))
const btn = 'flex h-[34px] shrink-0 items-center gap-1.5 rounded-ctl px-2.5 text-[13px] text-surface outline-none hover:bg-surface/10 focus-visible:shadow-focus disabled:opacity-50 touch:h-11'
const item = 'flex h-[34px] w-full items-center rounded-ctl px-2.5 text-left text-[13px] text-ink-800 hover:bg-surface-subtle disabled:opacity-50 disabled:hover:bg-transparent touch:h-11'
</script>

<template>
  <div ref="root" class="relative max-w-full" @keydown.esc="moreOpen = false">
  <div
    role="region"
    :aria-label="t('Selected patients', 'Pacientes seleccionados')"
    data-cy="bulk-bar"
    class="flex max-w-full items-center gap-1 overflow-x-auto rounded-card bg-ink-900 py-1.5 pl-4 pr-1.5 shadow-popover [scrollbar-width:none]"
  >
    <span data-cy="bulk-count" class="shrink-0 whitespace-nowrap text-[13px] font-medium text-surface">{{ countLabel }}</span>
    <button
      v-if="matchingTotal !== null"
      type="button"
      data-cy="bulk-select-all-matching"
      class="ml-2 shrink-0 whitespace-nowrap rounded-ctlSm text-[13px] text-surface/70 outline-none hover:text-surface focus-visible:shadow-focus"
      @click="emit('selectAllMatching')"
    >
      {{ t(`Select all ${matchingTotal} that match`, `Seleccionar los ${matchingTotal.toLocaleString(locale)} que coinciden`) }}
    </button>
    <span aria-hidden="true" class="mx-2 h-5 w-px shrink-0 bg-surface/20" />

    <button v-if="can.send" type="button" data-cy="bulk-send" :class="btn" :disabled="busy" @click="emit('send')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-3.5 w-3.5"><path d="M21 3 10 14M21 3l-7 18-4-7-7-4z" /></svg>
      {{ t('Message', 'Mensaje') }}
    </button>
    <button type="button" data-cy="bulk-add-to-list" :class="btn" :disabled="busy" @click="emit('addToList')">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true" class="h-3.5 w-3.5"><path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" /></svg>
      {{ t('Add to a list', 'A una lista') }}
    </button>
    <template v-if="can.edit">
      <button type="button" data-cy="bulk-tags" :class="btn" :disabled="busy" @click="emit('tags')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-3.5 w-3.5"><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" /><circle cx="7.5" cy="7.5" r="1.2" /></svg>
        {{ t('Tags', 'Etiquetas') }}
      </button>
      <button type="button" data-cy="bulk-practitioner" :class="btn" :disabled="busy" @click="emit('practitioner')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true" class="h-3.5 w-3.5"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>
        {{ t('Practitioner', 'Profesional') }}
      </button>
      <button v-if="can.inactivate" type="button" data-cy="bulk-archive" :class="btn" :disabled="busy" @click="emit('inactivate')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true" class="h-3.5 w-3.5"><rect x="3" y="4" width="18" height="5" rx="1" /><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" /></svg>
        {{ t('Mark as inactive', 'Marcar como inactivo') }}
      </button>
    </template>

    <button
      type="button"
      data-cy="bulk-more"
      :aria-expanded="moreOpen"
      aria-haspopup="menu"
      :aria-label="t('More actions', 'Más acciones')"
      :data-tip="t('More actions', 'Más acciones')"
      :class="btn"
      @click="moreOpen = !moreOpen"
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="h-4 w-4"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
    </button>

    <button
      type="button"
      data-cy="bulk-clear"
      :aria-label="t('Clear the selection', 'Deseleccionar')"
      :data-tip="t('Clear the selection', 'Deseleccionar')"
      :class="btn"
      @click="emit('clear')"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" class="h-3.5 w-3.5"><path d="M18 6 6 18M6 6l12 12" /></svg>
    </button>
  </div>

  <!-- Beside the bar rather than in it: the bar scrolls sideways on a
  phone and would clip it. -->
    <div
      v-if="moreOpen"
      role="menu"
      data-cy="bulk-more-menu"
      class="absolute bottom-[calc(100%+8px)] right-10 z-40 w-[230px] rounded-card border border-line bg-surface p-1.5 shadow-popover"
    >
      <button type="button" role="menuitem" data-cy="patients-export" :class="item" :disabled="exporting || exportsBlocked" @click="pick(() => emit('export'))">
        {{ exporting ? t('Exporting…', 'Exportando…') : t('Export', 'Exportar') }}
        <span class="ml-auto"><ExportTrialTip /></span>
      </button>
      <button v-if="can.activate" type="button" role="menuitem" data-cy="bulk-reactivate" :class="item" :disabled="busy" @click="pick(() => emit('activate'))">{{ t('Mark as active', 'Marcar como activo') }}</button>
      <button v-if="can.type" type="button" role="menuitem" data-cy="bulk-patient-type" :class="item" :disabled="busy" @click="pick(() => emit('type'))">{{ t('Patient type', 'Tipo de paciente') }}</button>
      <button v-if="can.exercises" type="button" role="menuitem" data-cy="bulk-assign-exercises" :class="item" :disabled="busy" @click="pick(() => emit('exercises'))">{{ t('Assign exercises', 'Asignar ejercicios') }}</button>
      <button v-if="can.removeFromList" type="button" role="menuitem" data-cy="bulk-remove-from-list" :class="item" :disabled="busy" @click="pick(() => emit('removeFromList'))">{{ t('Remove from this list', 'Quitar de esta lista') }}</button>
    </div>
  </div>
</template>
