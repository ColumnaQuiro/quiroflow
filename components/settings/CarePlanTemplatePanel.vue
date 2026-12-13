<script setup lang="ts">
import type { Json } from '~/types/database.types'
import { cleanVisitMarkers, MAX_VISIT_MARKERS } from '~/utils/carePlanVisitMarkers'
import { cleanNextPhases, MAX_NEXT_PHASES, type CarePlanNextPhase } from '~/utils/carePlanPhases'
import type { CarePlanTemplate } from '~/utils/carePlanTemplates'

// One care plan template, in a panel over Settings › Planes de cuidados
// (canvas «Ajustes 8», 13 Dec 2026). It replaces the plan form the page used
// to open as a dialog, and says a template the way the canvas does:
//
//   Ritmo       one row per phase -- «3 cada 1 semana · 12 visitas» -- with
//               «+ Añadir fase» and «La última sigue sin fin». The first row
//               is the template's own cadence and length; the rest are its
//               next_phases, which start by themselves as the one before
//               ends. Only the last may have no end (care_plan_next_phases_valid).
//   Revisiones  the re-exam visits (visit_markers), counted from the start.
//
// «Cómo se paga» is gone from templates: nothing ever charged by it, and a
// template cannot name a patient's bono or membership anyway. The patient's
// own plan still links them. payment_kind is left as it is in the row.
//
// An existing template saves as each field is left; a new one is created
// with «Crear plantilla» first, as every other panel in Ajustes.

interface PhaseRow {
  visits_per_period: number
  frequency_value: number
  frequency_unit: 'week' | 'month'
  total_visits: number
}
interface MarkerRow {
  at: number
  repeat: boolean
  every: number
  appointment_type_id: string
  label: string
}

const props = defineProps<{ template: CarePlanTemplate | null; nextOrder: number }>()
const emit = defineEmits<{ close: []; changed: [id: string]; remove: [tpl: CarePlanTemplate] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()

const id = ref<string | null>(props.template?.id ?? null)
const name = ref(props.template?.name ?? '')
const phases = ref<PhaseRow[]>(initialPhases(props.template))
const lastOpen = ref(lastIsOpen(props.template))
const markers = ref<MarkerRow[]>(
  (props.template?.visit_markers ?? []).map((m) => ({ at: m.at, repeat: !!m.every, every: m.every ?? m.at, appointment_type_id: m.appointment_type_id ?? '', label: m.label ?? '' })),
)
const appointmentTypes = ref<{ id: string; name: string }[]>([])
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
const error = ref('')
const creating = ref(false)

function initialPhases(tpl: CarePlanTemplate | null): PhaseRow[] {
  if (!tpl) return [{ visits_per_period: 2, frequency_value: 1, frequency_unit: 'week', total_visits: 12 }]
  const all: CarePlanNextPhase[] = [
    { visits_per_period: tpl.visits_per_period, frequency_value: tpl.frequency_value, frequency_unit: tpl.frequency_unit, total_visits: tpl.total_visits },
    ...tpl.next_phases,
  ]
  // An open phase shows the length it would have if it were closed again.
  return all.map((p) => ({ visits_per_period: p.visits_per_period, frequency_value: p.frequency_value, frequency_unit: p.frequency_unit, total_visits: p.total_visits ?? 12 }))
}
function lastIsOpen(tpl: CarePlanTemplate | null): boolean {
  if (!tpl) return false
  if (tpl.total_visits === null) return true
  const last = tpl.next_phases[tpl.next_phases.length - 1]
  return !!last && last.total_visits === null
}

onMounted(async () => {
  const { data } = await supabase.from('appointment_types').select('id, name').is('archived_at', null).order('sort_order').order('name')
  appointmentTypes.value = (data as { id: string; name: string }[] | null) ?? []
  if (!id.value) nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="template-name-input"]')?.focus())
})

const whole = (v: unknown, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(v) || min)))

function row() {
  const clean = phases.value.map((p, i) => ({
    visits_per_period: whole(p.visits_per_period, 1, 7),
    frequency_value: whole(p.frequency_value, 1, 52),
    frequency_unit: p.frequency_unit,
    total_visits: lastOpen.value && i === phases.value.length - 1 ? null : whole(p.total_visits, 1, 200),
  }))
  const [first, ...rest] = clean
  return {
    name: name.value.trim().slice(0, 80),
    visits_per_period: first!.visits_per_period,
    frequency_value: first!.frequency_value,
    frequency_unit: first!.frequency_unit,
    total_visits: first!.total_visits,
    next_phases: (first!.total_visits === null ? [] : cleanNextPhases(rest)) as unknown as Json,
    visit_markers: cleanVisitMarkers(
      markers.value.map((m) => ({ at: whole(m.at, 1, 999), every: m.repeat ? whole(m.every, 1, 999) : null, appointment_type_id: m.appointment_type_id || null, label: m.label })),
    ) as unknown as Json,
  }
}

async function create() {
  error.value = ''
  if (!name.value.trim()) {
    error.value = t('Give the template a name.', 'Ponle un nombre a la plantilla.')
    return
  }
  creating.value = true
  const { data, error: e } = await supabase
    .from('care_plan_templates')
    .insert({ ...row(), account_id: store.accountId!, sort_order: props.nextOrder })
    .select('id')
    .single()
  creating.value = false
  if (e || !data) {
    error.value = `${t('The template was not saved.', 'No se ha guardado la plantilla.')} (${e?.message ?? ''})`
    return
  }
  id.value = data.id
  saveState.value = 'saved'
  emit('changed', data.id)
}

// An existing one: every change is written as it is left.
async function save() {
  if (!id.value) return
  error.value = ''
  if (!name.value.trim()) {
    error.value = t('Give the template a name.', 'Ponle un nombre a la plantilla.')
    return
  }
  saveState.value = 'saving'
  const { error: e } = await supabase.from('care_plan_templates').update(row()).eq('id', id.value)
  if (e) {
    saveState.value = 'error'
    error.value = e.message
    return
  }
  saveState.value = 'saved'
  emit('changed', id.value)
}

function addPhase() {
  const last = phases.value[phases.value.length - 1]!
  // One step less often than the phase before: 2 a week -> 1 a week -> every 2 weeks.
  const fewer = last.visits_per_period > 1
  phases.value.push({
    visits_per_period: fewer ? last.visits_per_period - 1 : 1,
    frequency_value: fewer ? last.frequency_value : Math.min(52, last.frequency_value + 1),
    frequency_unit: last.frequency_unit,
    total_visits: 12,
  })
  save()
}
function removePhase(i: number) {
  phases.value.splice(i, 1)
  save()
}
function addMarker() {
  const last = markers.value[markers.value.length - 1]
  markers.value.push(last ? { ...last, at: last.at + 6, label: '' } : { at: 6, repeat: false, every: 6, appointment_type_id: '', label: '' })
  save()
}
function removeMarker(i: number) {
  markers.value.splice(i, 1)
  save()
}

const current = computed(() => (props.template && props.template.id === id.value ? props.template : null))

const input = 'h-9 touch:h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-2 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const num = `${input} w-[52px] text-center tabular-nums`
const fieldRow = 'flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line-row py-2 text-[14px]'
const fieldLabel = 'flex w-[120px] shrink-0 items-center gap-1 text-ink-500'
const h3 = 'flex flex-1 items-center gap-1 text-[15px] font-medium text-ink-900'
const ghostBtn = 'inline-flex h-[34px] items-center gap-1.5 rounded-ctl px-2.5 text-[14px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40 touch:h-11'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40'
</script>

<template>
  <SettingsSidePanel :title="id ? name || t('Template', 'Plantilla') : t('New template', 'Nueva plantilla')" cy="template-panel" @close="emit('close')">
    <template v-if="current" #actions>
      <SettingsRowMenu :name="current.name" cy="template-more" :items="[{ label: t('Delete template', 'Eliminar plantilla'), action: () => emit('remove', current!), danger: true, cy: 'template-panel-delete' }]" />
    </template>

    <section>
      <label :class="fieldRow">
        <span :class="fieldLabel">{{ t('Name', 'Nombre') }}</span>
        <input v-model="name" type="text" maxlength="80" :placeholder="t('Initial phase', 'Fase inicial')" :class="[input, 'flex-1 px-3']" data-cy="template-name-input" @change="save" @keydown.enter.prevent="id ? save() : create()" />
      </label>
      <div class="border-t border-line-row" />
    </section>

    <section aria-labelledby="h-rhythm" data-cy="template-phases">
      <div class="flex items-center pb-2">
        <h3 id="h-rhythm" :class="h3">
          {{ t('Rhythm', 'Ritmo') }}
          <SettingsHelpIcon :text="t('Each row is a phase. When one ends, the next starts on its own. Re-exams are counted within each phase.', 'Cada fila es una fase. Cuando termina una, empieza la siguiente sola. Las revisiones se cuentan dentro de cada fase.')" />
        </h3>
      </div>
      <div v-for="(p, i) in phases" :key="i" :class="fieldRow" class="!gap-x-2" data-cy="template-phase">
        <input v-model.number="p.visits_per_period" type="number" min="1" max="7" :aria-label="t(`Visits per period, phase ${i + 1}`, `Visitas por periodo, fase ${i + 1}`)" :class="num" data-cy="template-phase-visits" @change="save" />
        <span class="text-ink-500">{{ t('every', 'cada') }}</span>
        <input v-model.number="p.frequency_value" type="number" min="1" max="52" :aria-label="t(`Every how many, phase ${i + 1}`, `Cada cuántas, fase ${i + 1}`)" :class="num" data-cy="template-phase-every" @change="save" />
        <select v-model="p.frequency_unit" :aria-label="t(`Unit, phase ${i + 1}`, `Unidad, fase ${i + 1}`)" :class="[input, 'w-[104px]']" data-cy="template-phase-unit" @change="save">
          <option value="week">{{ p.frequency_value === 1 ? t('week', 'semana') : t('weeks', 'semanas') }}</option>
          <option value="month">{{ p.frequency_value === 1 ? t('month', 'mes') : t('months', 'meses') }}</option>
        </select>
        <span class="text-ink-500">·</span>
        <template v-if="lastOpen && i === phases.length - 1">
          <span class="text-ink-900" data-cy="template-phase-open">{{ t('no end', 'sin fin') }}</span>
        </template>
        <template v-else>
          <input v-model.number="p.total_visits" type="number" min="1" max="200" :aria-label="t(`Visits, phase ${i + 1}`, `Visitas, fase ${i + 1}`)" :class="num" data-cy="template-phase-total" @change="save" />
          <span class="text-ink-500">{{ t('visits', 'visitas') }}</span>
        </template>
        <button v-if="i > 0" type="button" :class="[iconBtn, 'ml-auto']" :aria-label="t(`Remove phase ${i + 1}`, `Quitar la fase ${i + 1}`)" :title="t(`Remove phase ${i + 1}`, `Quitar la fase ${i + 1}`)" data-cy="template-phase-remove" @click="removePhase(i)">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
      <div class="flex flex-wrap items-center gap-4 border-t border-line-row py-2">
        <button type="button" :class="ghostBtn" :disabled="phases.length > MAX_NEXT_PHASES" data-cy="template-phase-add" @click="addPhase">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          {{ t('Add phase', 'Añadir fase') }}
        </button>
        <label class="ml-auto flex items-center gap-2 text-[14px] text-ink-900">
          <input v-model="lastOpen" type="checkbox" class="h-4 w-4 accent-ink-900" data-cy="template-last-open" @change="save" />
          {{ t('The last one goes on with no end', 'La última sigue sin fin') }}
        </label>
      </div>
      <div class="border-t border-line-row" />
    </section>

    <section aria-labelledby="h-reexams" data-cy="template-markers">
      <div class="flex items-center pb-2">
        <h3 id="h-reexams" :class="h3">
          {{ t('Re-exams', 'Revisiones') }}
          <SettingsHelpIcon :text="t('Counted from the start of the plan, booked visits included. With a type, booking that visit as anything else is flagged.', 'Contadas desde el inicio del plan, incluidas las reservadas. Con un tipo, se avisa si esa visita se reserva como otra cosa.')" />
        </h3>
      </div>
      <div v-for="(m, i) in markers" :key="i" :class="fieldRow" class="!gap-x-2" data-cy="template-marker">
        <span class="text-ink-900">{{ t('At visit', 'En la visita') }}</span>
        <input v-model.number="m.at" type="number" min="1" max="999" :aria-label="t('Visit number', 'Número de visita')" :class="num" data-cy="template-marker-at" @change="save" />
        <label class="flex items-center gap-1.5 text-ink-500">
          <input v-model="m.repeat" type="checkbox" class="h-4 w-4 accent-ink-900" data-cy="template-marker-repeat" @change="save" />
          {{ t('and every', 'y cada') }}
        </label>
        <input v-if="m.repeat" v-model.number="m.every" type="number" min="1" max="999" :aria-label="t('Every how many visits', 'Cada cuántas visitas')" :class="num" data-cy="template-marker-every" @change="save" />
        <select v-model="m.appointment_type_id" :aria-label="t('Booked as', 'Se reserva como')" :class="[input, 'min-w-[140px] flex-1']" data-cy="template-marker-type" @change="save">
          <option value="">{{ t('Any type', 'Cualquier tipo') }}</option>
          <option v-for="ty in appointmentTypes" :key="ty.id" :value="ty.id">{{ ty.name }}</option>
        </select>
        <button type="button" :class="iconBtn" :aria-label="t(`Remove the re-exam at visit ${m.at}`, `Quitar la revisión de la visita ${m.at}`)" :title="t(`Remove the re-exam at visit ${m.at}`, `Quitar la revisión de la visita ${m.at}`)" data-cy="template-marker-remove" @click="removeMarker(i)">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
      <div class="border-t border-line-row py-2">
        <button type="button" :class="ghostBtn" :disabled="markers.length >= MAX_VISIT_MARKERS" data-cy="template-marker-add" @click="addMarker">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          {{ t('Add re-exam', 'Añadir revisión') }}
        </button>
      </div>
      <div class="border-t border-line-row" />
    </section>

    <p v-if="error" role="alert" class="text-[13px] text-danger-text" data-cy="template-error">{{ error }}</p>
    <div v-if="!id" class="flex items-center gap-2">
      <UiBtn type="button" variant="primary" :disabled="creating" data-cy="template-save" @click="create">{{ creating ? t('Creating…', 'Creando…') : t('Create template', 'Crear plantilla') }}</UiBtn>
      <UiBtn type="button" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
    </div>
    <SettingsSaveState :state="saveState" />
  </SettingsSidePanel>
</template>
