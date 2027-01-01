<script setup lang="ts">
import type { ExerciseScheduleTemplate } from '../../composables/useExerciseSchedules'
import type { PickableExercise } from '../../utils/exerciseLibrary'

// The library's schedules ("pautas"): a clinic's plan of which exercises a
// patient gets at each visit of their care -- "from visit 1 these, from visit
// 6 these". Picked on a patient's record, where it is copied and adjusted for
// them, so editing or deleting one here changes nothing a patient already has.
const props = defineProps<{ accountId: string; teamMemberId: string | null; /** The whole library, archived ones too. */ exercises: PickableExercise[] }>()

const t = useT()
const { showToast } = useToast()
const { templates, loading, load, save, remove } = useExerciseSchedules({ accountId: () => props.accountId, teamMemberId: () => props.teamMemberId })
const exercisePrograms = useExercisePrograms({ accountId: () => props.accountId })
const reload = async () => void (await Promise.all([load(), exercisePrograms.load()]))
onMounted(reload)

const editing = ref<ExerciseScheduleTemplate | 'new' | null>(null)
const deleting = ref<ExerciseScheduleTemplate | null>(null)
const deletingBusy = ref(false)
async function confirmDelete() {
  if (!deleting.value) return
  deletingBusy.value = true
  const ok = await remove(deleting.value.id)
  deletingBusy.value = false
  deleting.value = null
  if (ok) editing.value = null
  else showToast(t("Couldn't delete it. Try again.", 'No se ha podido eliminar. Inténtalo de nuevo.'), 'error')
}
const menuOf = (s: ExerciseScheduleTemplate, inPanel = false) => [
  ...(inPanel ? [] : [{ label: t('Edit', 'Editar'), action: () => void (editing.value = s), cy: 'schedule-edit' }]),
  { label: t('Delete', 'Eliminar'), action: () => void (deleting.value = s), danger: true, divider: !inPanel, cy: 'schedule-delete' },
]
const byId = computed(() => new Map(props.exercises.map((e) => [e.id, e])))
const picturesOf = (s: ExerciseScheduleTemplate) => [...new Set(s.steps.flatMap((st) => st.items.map((i) => i.exercise_id)))].map((id) => byId.value.get(id))
/** "3 steps · visits 1, 4 and 8". */
function stepsLabel(s: ExerciseScheduleTemplate) {
  const visits = s.steps.map((st) => String(st.from_visit))
  if (visits.length === 1) return t(`1 step · visit ${visits[0]}`, `1 paso · visita ${visits[0]}`)
  const list = new Intl.ListFormat(t('en-GB', 'es-ES'), { type: 'conjunction' }).format(visits)
  return t(`${visits.length} steps · visits ${list}`, `${visits.length} pasos · visitas ${list}`)
}

// The count is for the page's tab label.
defineExpose({ reload, openNew: () => void (editing.value = 'new'), count: computed(() => templates.value.length) })
</script>

<template>
  <div data-cy="schedules">
    <div v-if="loading" class="border-t border-line">
      <div v-for="i in 2" :key="i" class="flex h-16 items-center border-b border-line-row"><UiSkeleton class="h-4 w-60 rounded-ctlSm" /></div>
    </div>
    <p v-else-if="!templates.length" class="border-t border-line px-4 py-10 text-center text-[13px] text-ink-muted">
      {{ exercises.length ? t('No schedules yet. One says which exercises a patient gets at each visit.', 'Aún no hay pautas. Una pauta dice qué ejercicios recibe el paciente en cada visita.') : t('Add exercises to the library first.', 'Primero añade ejercicios a la biblioteca.') }}
    </p>
    <ul v-else class="border-t border-line">
      <li v-for="s in templates" :key="s.id" class="group relative flex h-16 items-center gap-4 border-b border-line-row hover:bg-surface-subtle" data-cy="schedule-row">
        <button type="button" class="flex h-full min-w-0 flex-1 items-center gap-4 text-left outline-none after:absolute after:inset-0 focus-visible:after:shadow-focus" data-cy="schedule-open" @click="editing = s">
          <ExercisesThumbStrip :exercises="picturesOf(s)" class="hidden sm:flex" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[13.5px] text-ink-900" data-cy="schedule-row-name">{{ s.name }}</span>
            <span class="block truncate text-[12.5px] text-ink-muted">{{ stepsLabel(s) }}<template v-if="s.description"> — {{ s.description }}</template></span>
          </span>
        </button>
        <UiMenu :name="s.name" :items="menuOf(s)" cy="schedule-row-menu" class="z-[1] shrink-0 focus-within:z-10 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0" />
      </li>
    </ul>

    <ExercisesSchedulePanel v-if="editing" :schedule="editing === 'new' ? null : editing" :exercises="exercises" :programs="exercisePrograms.programs.value" :menu="editing === 'new' ? [] : menuOf(editing, true)" :save="save" @close="editing = null" />
    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete ${deleting.name}?`, `¿Eliminar ${deleting.name}?`)"
      :confirm-label="t('Delete schedule', 'Eliminar pauta')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="deletingBusy"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      {{ t('Patients who were given it keep their own copy; only the template goes.', 'Los pacientes que la tienen conservan su copia; solo se elimina la plantilla.') }}
    </UiConfirmDialog>
  </div>
</template>
