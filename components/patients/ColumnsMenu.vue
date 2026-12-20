<script setup lang="ts">
// Which columns the patient list shows, behind an icon (canvas «Lista de
// pacientes · lujo y simplicidad», 20 Dec 2026). The patient's own column is
// always there; the rest are ticked on and off here and remembered in this
// browser by the page (utils/patientColumns.ts).
import { DEFAULT_PATIENT_COLUMNS, PATIENT_COLUMN_ORDER, type PatientColumn } from '~/utils/patientColumns'

const columns = defineModel<PatientColumn[]>({ required: true })
const t = useT()

const ALL = computed<{ key: PatientColumn; label: string }[]>(() => [
  { key: 'dob', label: t('Date of birth', 'Fecha de nacimiento') },
  { key: 'contact', label: t('Contact', 'Contacto') },
  { key: 'status', label: t('Status', 'Estado') },
  { key: 'lastVisit', label: t('Last visit', 'Última visita') },
  { key: 'nextVisit', label: t('Next visit', 'Próxima cita') },
  { key: 'carePlan', label: t('Care plan', 'Plan de cuidados') },
  { key: 'tags', label: t('Tags', 'Etiquetas') },
  { key: 'balance', label: t('Balance', 'Saldo') },
])

const open = ref(false)
const root = ref<HTMLElement | null>(null)
function onDocPointer(e: PointerEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('pointerdown', onDocPointer))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointer))

function toggle(key: PatientColumn) {
  const on = new Set(columns.value)
  if (on.has(key)) on.delete(key)
  else on.add(key)
  // Kept in the table's order, whatever order they were ticked in.
  columns.value = PATIENT_COLUMN_ORDER.filter((k) => on.has(k))
}
</script>

<template>
  <div ref="root" class="relative" @keydown.esc="open = false">
    <button
      type="button"
      data-cy="columns-toggle"
      :aria-expanded="open"
      aria-haspopup="menu"
      :aria-label="t('Columns', 'Columnas')"
      :data-tip="t('Columns', 'Columnas')"
      class="flex h-[34px] w-[34px] items-center justify-center rounded-ctl text-ink-700 outline-none hover:bg-surface-subtle focus-visible:shadow-focus touch:h-11 touch:w-11"
      :class="open ? 'bg-surface-subtle' : ''"
      @click="open = !open"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M9.5 4.5v15M14.5 4.5v15" /></svg>
    </button>

    <div
      v-if="open"
      role="menu"
      data-cy="columns-menu"
      class="absolute right-0 top-[calc(100%+6px)] z-40 w-[250px] rounded-card border border-line bg-surface p-1.5 text-[13px] text-ink-800 shadow-popover"
    >
      <p class="flex h-[34px] items-center gap-2.5 px-2.5 text-ink-muted">
        <svg viewBox="0 0 16 16" aria-hidden="true" class="h-4 w-4 shrink-0"><rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="currentColor" opacity=".35" /><path d="m4.5 8 2.3 2.2L11.5 5.5" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        {{ t('Patient', 'Paciente') }}
      </p>
      <label
        v-for="c in ALL"
        :key="c.key"
        role="menuitemcheckbox"
        :aria-checked="columns.includes(c.key)"
        class="flex h-[34px] cursor-pointer items-center gap-2.5 rounded-ctl px-2.5 hover:bg-surface-subtle touch:h-11"
      >
        <input type="checkbox" :data-cy="`column-${c.key}`" class="h-4 w-4 cursor-pointer accent-ink-900" :checked="columns.includes(c.key)" @change="toggle(c.key)" />
        {{ c.label }}
      </label>
      <div class="mt-1 border-t border-line-divider px-2.5 pb-1 pt-2">
        <button type="button" data-cy="columns-reset" class="rounded-ctlSm text-[13px] text-ink-muted outline-none hover:text-ink-900 focus-visible:shadow-focus" @click="columns = [...DEFAULT_PATIENT_COLUMNS]">
          {{ t('Reset', 'Reiniciar') }}
        </button>
      </div>
    </div>
  </div>
</template>
