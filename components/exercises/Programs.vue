<script setup lang="ts">
import type { ExerciseProgram } from '../../composables/useExercisePrograms'
import type { PickableExercise } from '../../utils/exerciseLibrary'

// The library's programmes: a named set of its exercises with their usual
// dose, picked on a patient's record to assign them all at once. A programme
// is a template -- assigning copies it -- so editing or deleting one changes
// nothing a patient already has, which is why delete needs no archive step.
const props = defineProps<{ accountId: string; /** The whole library, archived ones too. */ exercises: PickableExercise[] }>()
const emit = defineEmits<{ changed: [] }>()

const t = useT()
const { showToast } = useToast()
const { programs, loading, load, save, remove } = useExercisePrograms({ accountId: () => props.accountId })
onMounted(load)

const editing = ref<ExerciseProgram | 'new' | null>(null)
function close(changed: boolean) {
  editing.value = null
  if (changed) emit('changed')
}
const deleting = ref<ExerciseProgram | null>(null)
const deletingBusy = ref(false)
async function confirmDelete() {
  if (!deleting.value) return
  deletingBusy.value = true
  const ok = await remove(deleting.value.id)
  deletingBusy.value = false
  deleting.value = null
  if (!ok) {
    showToast(t("Couldn't delete it. Try again.", 'No se ha podido eliminar. Inténtalo de nuevo.'), 'error')
    return
  }
  close(true)
}
const menuOf = (p: ExerciseProgram, inPanel = false) => [
  ...(inPanel ? [] : [{ label: t('Edit', 'Editar'), action: () => void (editing.value = p), cy: 'program-edit' }]),
  { label: t('Delete', 'Eliminar'), action: () => void (deleting.value = p), danger: true, divider: !inPanel, cy: 'program-delete' },
]
const namesOf = (p: ExerciseProgram) => p.exercise_program_items.map((i) => (i.exercises?.archived_at ? `${i.exercises.name} (${t('archived', 'archivado')})` : i.exercises?.name)).filter(Boolean).join(' · ')

// The count is for the page's tab label.
defineExpose({ reload: load, openNew: () => void (editing.value = 'new'), count: computed(() => programs.value.length) })
</script>

<template>
  <div data-cy="programs">
    <div v-if="loading" class="border-t border-line">
      <div v-for="i in 2" :key="i" class="flex h-16 items-center border-b border-line-row"><UiSkeleton class="h-4 w-60 rounded-ctlSm" /></div>
    </div>
    <p v-else-if="!programs.length" class="border-t border-line px-4 py-10 text-center text-[13px] text-ink-muted">
      {{ exercises.length ? t("No programmes yet. Make one here, or save a patient's exercises as one from their record.", 'Aún no hay programas. Crea uno aquí, o guarda los ejercicios de un paciente como programa desde su ficha.') : t('Add exercises to the library first.', 'Primero añade ejercicios a la biblioteca.') }}
    </p>
    <ul v-else class="border-t border-line">
      <li v-for="p in programs" :key="p.id" class="group relative flex h-16 items-center gap-4 border-b border-line-row hover:bg-surface-subtle" data-cy="program-row">
        <button type="button" class="flex h-full min-w-0 flex-1 items-center gap-4 text-left outline-none after:absolute after:inset-0 focus-visible:after:shadow-focus" data-cy="program-open" @click="editing = p">
          <ExercisesThumbStrip :exercises="p.exercise_program_items.map((i) => i.exercises)" class="hidden sm:flex" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[13.5px] text-ink-900"><span data-cy="program-row-name">{{ p.name }}</span><span class="text-ink-muted"> · {{ p.exercise_program_items.length === 1 ? t('1 exercise', '1 ejercicio') : t(`${p.exercise_program_items.length} exercises`, `${p.exercise_program_items.length} ejercicios`) }}</span></span>
            <span class="block truncate text-[12.5px] text-ink-muted"><template v-if="p.description">{{ p.description }} — </template>{{ namesOf(p) }}</span>
          </span>
        </button>
        <UiMenu :name="p.name" :items="menuOf(p)" cy="program-row-menu" class="z-[1] shrink-0 focus-within:z-10 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0" />
      </li>
    </ul>

    <ExercisesProgramPanel v-if="editing" :program="editing === 'new' ? null : editing" :exercises="exercises" :menu="editing === 'new' ? [] : menuOf(editing, true)" :save="save" @close="close" />
    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete ${deleting.name}?`, `¿Eliminar ${deleting.name}?`)"
      :confirm-label="t('Delete programme', 'Eliminar programa')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="deletingBusy"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      {{ t('Patients who were given it keep their exercises; only the programme goes.', 'Los pacientes a los que se asignó conservan sus ejercicios; solo se elimina el programa.') }}
    </UiConfirmDialog>
  </div>
</template>
