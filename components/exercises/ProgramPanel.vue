<script setup lang="ts">
import type { ExerciseProgram, ProgramItem } from '../../composables/useExercisePrograms'
import type { AutoSaveOutcome } from '../../composables/useAutoSave'
import { blankScheduleItem, type DraftScheduleItem } from '../../utils/exerciseSchedule'
import type { PickableExercise } from '../../utils/exerciseLibrary'
import type { UiMenuItemDef } from '../ui/Menu.vue'

// One programme, in a panel: an existing one saves itself, a new one is
// created with its button (as ExercisesEditor).
const props = defineProps<{
  program: ExerciseProgram | null
  exercises: PickableExercise[]
  menu: UiMenuItemDef[]
  save: (p: { id: string | null; name: string; description: string | null; items: ProgramItem[] }) => Promise<{ id: string } | { error: string }>
}>()
const emit = defineEmits<{ close: [changed: boolean] }>()

const t = useT()
const form = reactive({
  name: props.program?.name ?? '',
  description: props.program?.description ?? '',
  items: (props.program?.exercise_program_items ?? []).map<DraftScheduleItem>((i) => ({ exercise_id: i.exercise_id, sets: i.sets ? String(i.sets) : '', reps: i.reps ?? '', frequency: i.frequency ?? '', notes: i.notes ?? '', progressive: !!i.progressive })),
})
const snapshot = () => JSON.stringify(form)
const stored = ref(snapshot())
const dirty = () => snapshot() !== stored.value
const changed = ref(false)
const byId = computed(() => new Map(props.exercises.map((e) => [e.id, e])))

function problem(): string | null {
  if (!form.name.trim()) return t('Give the programme a name.', 'Pon un nombre al programa.')
  if (!form.items.length) return t('Add at least one exercise.', 'Añade al menos un ejercicio.')
  if (form.items.some((i) => !i.progressive && i.sets.trim() && !/^[1-9]\d?$/.test(i.sets.trim()))) return t('Sets must be a whole number.', 'Las series deben ser un número entero.')
  return null
}
async function write(): Promise<AutoSaveOutcome> {
  const json = snapshot()
  const result = await props.save({
    id: props.program?.id ?? null,
    name: form.name.trim(),
    description: form.description.trim() || null,
    // Progressive has no numbers; any typed before it was ticked are dropped.
    items: form.items.map((i) => ({ exercise_id: i.exercise_id, sets: !i.progressive && i.sets.trim() ? Number(i.sets) : null, reps: i.progressive ? null : i.reps.trim() || null, frequency: i.frequency.trim() || null, notes: i.notes.trim() || null, progressive: i.progressive })),
  })
  if ('error' in result) return { ok: false, state: 'error', message: result.error }
  stored.value = json
  changed.value = true
  return { ok: true }
}
const auto = useAutoSave({ source: snapshot, ready: () => !!props.program, dirty, hold: problem, save: write, delay: () => 700 })

const creating = ref(false)
const formError = ref('')
async function create() {
  formError.value = problem() ?? ''
  if (formError.value || creating.value) return
  creating.value = true
  const outcome = await write()
  creating.value = false
  if (outcome.ok) emit('close', true)
  else formError.value = outcome.message ?? ''
}
const asking = ref(false)
async function close() {
  if (props.program) await auto.flush()
  if (dirty()) asking.value = true
  else emit('close', changed.value)
}

function add(id: string) {
  if (!form.items.some((i) => i.exercise_id === id)) form.items.push({ ...blankScheduleItem(), exercise_id: id })
}
function move(from: number, to: number) {
  const [row] = form.items.splice(from, 1)
  if (row) form.items.splice(to, 0, row)
}
// Dragged by its handle: the row moves as it passes over the others.
const dragging = ref<number | null>(null)
function over(idx: number) {
  if (dragging.value === null || dragging.value === idx) return
  move(dragging.value, idx)
  dragging.value = idx
}
</script>

<template>
  <UiSheet width="lg" :title="program ? form.name || program.name : t('New programme', 'Nuevo programa')" :busy="creating" :keep-on-backdrop="!program" cy="program-form" @close="close">
    <template v-if="program" #actions>
      <UiAutoSaveStatus :state="auto.state.value" :message="auto.message.value" @retry="auto.flush()" />
      <UiMenu :name="program.name" :items="menu" cy="program-form-menu" />
    </template>

    <div class="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-y-2 border-b border-line pb-3 text-[13px]">
      <label for="program-name" class="text-ink-muted">{{ t('Name', 'Nombre') }}</label>
      <UiInput id="program-name" v-model="form.name" size="sm" class="w-full max-w-[360px]" :placeholder="t('e.g. Low back basics', 'p. ej. Lumbalgia básica')" data-cy="program-name" />
      <span class="flex items-center gap-1 text-ink-muted"><label for="program-description">{{ t('What for', 'Para qué') }}</label> <UiInfoTip :text="t('Only the team sees it.', 'Solo lo ve el equipo.')" /></span>
      <UiInput id="program-description" v-model="form.description" size="sm" class="w-full max-w-[360px]" data-cy="program-description" />
    </div>

    <div class="flex items-baseline justify-between pt-4 text-[13px] text-ink-muted">
      <span>{{ t('Exercises', 'Ejercicios') }} · {{ form.items.length }}</span>
      <span class="hidden text-[12.5px] sm:block">{{ t('Sets × reps or time · how often', 'Series × reps o tiempo · frecuencia') }}</span>
    </div>
    <ul>
      <ExercisesDoseRow
        v-for="(item, idx) in form.items"
        :key="item.exercise_id"
        v-model:item="form.items[idx]!"
        :exercise="byId.get(item.exercise_id) ?? null"
        cy="program-item"
        sortable
        :first="idx === 0"
        :last="idx === form.items.length - 1"
        :class="dragging === idx && 'opacity-50'"
        @grab="dragging = idx"
        @drop="dragging = null"
        @dragover.prevent="over(idx)"
        @move="move(idx, idx + $event)"
        @remove="form.items.splice(idx, 1)"
      />
    </ul>
    <ExercisesAddPicker :exercises="exercises" :taken="form.items.map((i) => i.exercise_id)" :label="t('Add exercise', 'Añadir ejercicio')" cy="program-item" @pick="add" />
    <p v-if="program" class="pt-2 text-[13px] text-ink-muted">{{ t('Nobody who already has it changes: a programme is copied when it is assigned.', 'Quien ya lo tiene no cambia: el programa se copia al asignarlo.') }}</p>
    <p v-if="formError" role="alert" class="pt-2 text-[13px] text-danger-text">{{ formError }}</p>

    <template v-if="!program" #footer>
      <UiBtn variant="ghost" :disabled="creating" @click="close">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :loading="creating" data-cy="program-save" @click="create">{{ t('Create programme', 'Crear programa') }}</UiBtn>
    </template>
  </UiSheet>
  <UiConfirmDialog v-if="asking" tone="danger" :title="t('Leave without saving?', '¿Salir sin guardar?')" :confirm-label="t('Leave', 'Salir')" :cancel-label="t('Keep editing', 'Seguir editando')" @confirm="emit('close', changed)" @cancel="asking = false">
    {{ problem() ?? t('The last changes are not saved.', 'Los últimos cambios no están guardados.') }}
  </UiConfirmDialog>
</template>
