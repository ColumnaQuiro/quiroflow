<script setup lang="ts">
import type { MyDayHistoryFilter, MyDayHistoryKind } from '~/composables/useMyDayHistory'

// The Historial column beside the note on Mi Día (canvas V3-C1): the
// patient's earlier notes, forms, files, exercises and posture assessments,
// newest first, a note showing its first lines. "Ampliar" opens the history
// in full over the note (PractitionerHistoryPanel); "Ocultar" folds the
// column to a thin strip, remembered on this device. Below lg it sits under
// the note and does not fold. `stacked` keeps it there at any width: the
// videoconsulta's side panel is narrow whatever the screen.
const props = defineProps<{ patientId: string; appointmentId: string; patientName: string; canEditNotes: boolean; stacked?: boolean }>()
const emit = defineEmits<{ bring: [section: 'Subjective', text: string] }>()
const t = useT()
const isLg = useMediaQuery('(min-width: 1024px)')
const beside = computed(() => isLg.value && !props.stacked)

const history = useMyDayHistory({ patientId: () => props.patientId, appointmentId: () => props.appointmentId })
const { items, loading, counts, firstAt, day, ago } = history

const HIDDEN_KEY = 'myday.historyHidden'
const hidden = ref(false)
onMounted(() => {
  try {
    hidden.value = localStorage.getItem(HIDDEN_KEY) === '1'
  } catch {
    // Blocked storage: shown, which is the default.
  }
})
function setHidden(v: boolean) {
  hidden.value = v
  try {
    localStorage.setItem(HIDDEN_KEY, v ? '1' : '0')
  } catch {
    // Not remembered; nothing else lost.
  }
}

const filter = ref<MyDayHistoryFilter>('all')
const FILTERS = computed<{ key: MyDayHistoryFilter; label: string }[]>(() => [
  { key: 'all', label: t('All', 'Todo') },
  { key: 'note', label: t('Notes', 'Notas') },
  { key: 'form', label: t('Forms', 'Formularios') },
  { key: 'file', label: t('Files', 'Archivos') },
  { key: 'exercise', label: t('Exercises', 'Ejercicios') },
  { key: 'posture', label: t('Posture', 'Postura') },
])
const ACTION: Record<MyDayHistoryKind, () => string> = {
  note: () => t('See the note', 'Ver la nota'),
  form: () => t('See it all', 'Ver entero'),
  file: () => t('Open', 'Abrir'),
  exercise: () => t('See', 'Ver'),
  posture: () => t('See', 'Ver'),
}
const shown = computed(() => (filter.value === 'all' ? items.value : items.value.filter((i) => i.kind === filter.value)))

// The panel, and what it opens on. What was done in it (a file uploaded, a
// note corrected) shows in the column once it closes.
const panel = ref<MyDayHistoryFilter | null>(null)
function openPanel(kind: MyDayHistoryFilter = filter.value) {
  panel.value = kind
}
function closePanel() {
  panel.value = null
  void history.load()
}
defineExpose({ openPanel })
</script>

<template>
  <div v-if="hidden && beside" class="flex w-11 shrink-0 flex-col items-center border-l border-line bg-surface-subtle2 pt-4" data-cy="myday-history" data-hidden="true">
    <button
      type="button"
      class="flex h-8 w-8 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle"
      :title="t('Show the history', 'Mostrar el historial')"
      :aria-label="t('Show the history', 'Mostrar el historial')"
      data-cy="myday-history-show"
      @click="setHidden(false)"
    >
      <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M10 2.5v11M7.5 6.5L6 8l1.5 1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>
  </div>
  <aside
    v-else
    class="flex shrink-0 flex-col border-t border-line bg-surface-subtle2"
    :class="stacked ? '' : 'lg:min-h-0 lg:w-[380px] lg:border-l lg:border-t-0'"
    :aria-label="t('History', 'Historial')"
    data-cy="myday-history"
  >
    <div class="flex items-center gap-1 px-[22px] pb-2.5 pt-[18px]">
      <h3 class="text-[15px] font-semibold text-ink-900">{{ t('History', 'Historial') }}</h3>
      <button
        type="button"
        class="ml-auto flex h-8 w-8 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle touch:h-11 touch:w-11"
        :title="t('Expand the history', 'Ampliar el historial')"
        :aria-label="t('Expand the history', 'Ampliar el historial')"
        data-cy="myday-history-expand"
        @click="openPanel()"
      >
        <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <button
        v-if="!stacked"
        type="button"
        class="hidden h-8 w-8 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle lg:flex"
        :title="t('Hide the history', 'Ocultar el historial')"
        :aria-label="t('Hide the history', 'Ocultar el historial')"
        data-cy="myday-history-hide"
        @click="setHidden(true)"
      >
        <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M10 2.5v11M6 6.5L7.5 8 6 9.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
    </div>
    <div class="flex gap-px overflow-x-auto border-b border-line px-3.5 pb-2.5 [scrollbar-width:none]" role="group" :aria-label="t('Show', 'Mostrar')">
      <button
        v-for="f in FILTERS"
        :key="f.key"
        type="button"
        class="inline-flex h-7 shrink-0 items-center rounded-pill px-[7px] text-[12px] touch:h-9"
        :class="filter === f.key ? 'bg-surface-subtle font-medium text-ink-900' : 'text-ink-700 hover:bg-surface-subtle'"
        :aria-pressed="filter === f.key"
        :data-cy="`myday-history-filter-${f.key}`"
        @click="filter = f.key"
      >{{ f.label }}</button>
    </div>
    <div class="px-[22px]" :class="stacked ? '' : 'lg:min-h-0 lg:flex-1 lg:overflow-y-auto'">
      <div v-if="loading" class="space-y-3 py-4" aria-busy="true">
        <UiSkeleton v-for="i in 4" :key="i" class="h-12 w-full rounded-ctlSm" />
      </div>
      <template v-else>
        <ul>
          <li v-for="it in shown" :key="it.key" class="flex flex-col gap-2 border-b border-line py-3.5" data-cy="myday-history-item" :data-kind="it.kind">
            <div class="flex items-baseline gap-2 text-[13.5px]">
              <span class="shrink-0 font-medium tabular-nums text-ink-900">{{ day(it.at) }}</span>
              <span class="min-w-0 truncate text-ink-700">{{ it.title }}</span>
              <span class="min-w-0 truncate text-[12px] text-ink-muted2">{{ it.meta }}</span>
              <button
                type="button"
                class="ml-auto flex h-7 w-7 shrink-0 items-center justify-center self-center rounded-ctlSm text-ink-muted2 hover:bg-surface-subtle hover:text-ink-900"
                :title="ACTION[it.kind]()"
                :aria-label="ACTION[it.kind]()"
                data-cy="myday-history-open"
                @click="openPanel(it.kind)"
              >
                <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
              </button>
            </div>
            <p v-for="(l, i) in it.lines.slice(0, 2)" :key="i" class="flex gap-2.5 text-[13px] leading-[1.5]">
              <span class="w-[66px] shrink-0 truncate text-[12.5px] text-ink-muted2">{{ l.k }}</span>
              <span class="line-clamp-2 min-w-0 flex-1 break-words text-ink-900">{{ l.v }}</span>
            </p>
          </li>
        </ul>
        <p v-if="!shown.length" class="py-8 text-center text-[13px] text-ink-muted2" data-cy="myday-history-empty">{{ t('Nothing here yet.', 'Aún no hay nada aquí.') }}</p>
      </template>
    </div>
  </aside>
  <PractitionerHistoryPanel
    v-if="panel"
    :patient-id="patientId"
    :patient-name="patientName"
    :items="items"
    :counts="counts"
    :first-at="firstAt"
    :day="day"
    :ago="ago"
    :initial="panel"
    :can-edit-notes="canEditNotes"
    @close="closePanel"
    @bring="(s, text) => emit('bring', s, text)"
  />
</template>
