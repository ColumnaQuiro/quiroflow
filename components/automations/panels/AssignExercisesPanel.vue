<script setup lang="ts">
import { exerciseDoseLabel } from '~/utils/exerciseDose'
import { HINT, LABEL, LINE, ROWS } from '~/utils/automationUi'

// Assign home exercises: a programme from the library, or a schedule by
// visit. An exercise the patient already has is not given twice, and a
// schedule is only started for someone who is not already following one.
const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()
const supabase = useSupabaseClient()
const config = computed(() => b.stepsById.value.get(props.stepId)!.config)
const set = (patch: Record<string, any>) => b.updateStepConfig(props.stepId, patch)
const mode = computed(() => (config.value.kind === 'schedule' || config.value.schedule_id ? 'schedule' : 'program'))

// What the programme holds, so nobody has to open the library to know.
const items = ref<{ id: string; sets: number | null; reps: string | null; progressive: boolean; exercise: { name: string; media_path: string | null; media_url: string | null; starter_key: string | null } | null }[]>([])
watch(
  () => config.value.program_id as string | null,
  async (id) => {
    items.value = []
    if (!id) return
    const { data } = await supabase
      .from('exercise_program_items')
      .select('id, sets, reps, progressive, exercise:exercises(name, media_path, media_url, starter_key)')
      .eq('program_id', id)
      .order('position')
    if (id === config.value.program_id) items.value = (data ?? []) as unknown as typeof items.value
  },
  { immediate: true },
)
</script>

<template>
  <div class="flex flex-col gap-6">
    <AutomationsInlineRadios
      :model-value="mode"
      :label="t('What is assigned', 'Qué se asigna')"
      :options="[{ value: 'program', label: t('A programme', 'Un programa'), test: 'assign-exercises-program-mode' }, { value: 'schedule', label: t('A schedule by visit', 'Una pauta por visita'), test: 'assign-exercises-schedule-mode' }]"
      @update:model-value="set($event === 'schedule' ? { kind: 'schedule', program_id: null } : { kind: 'program', schedule_id: null })"
    />
    <div class="flex flex-col gap-2">
      <label v-if="mode === 'program'" :class="LABEL">
        {{ t('Programme', 'Programa') }}
        <UiSelect class="w-full min-w-0" :model-value="config.program_id ?? ''" data-test="assign-exercises-program" @update:model-value="set({ program_id: String($event) || null })">
          <option value="">{{ t('Choose a programme…', 'Elige un programa…') }}</option>
          <option v-for="p in b.lookup.value.exercisePrograms ?? []" :key="p.id" :value="p.id">{{ p.name }}</option>
        </UiSelect>
      </label>
      <label v-else :class="LABEL">
        {{ t('Schedule', 'Pauta') }}
        <UiSelect class="w-full min-w-0" :model-value="config.schedule_id ?? ''" data-test="assign-exercises-schedule" @update:model-value="set({ schedule_id: String($event) || null })">
          <option value="">{{ t('Choose a schedule…', 'Elige una pauta…') }}</option>
          <option v-for="s in b.lookup.value.exerciseSchedules ?? []" :key="s.id" :value="s.id">{{ s.name }}</option>
        </UiSelect>
      </label>
      <div v-if="mode === 'program' && items.length" :class="[ROWS, 'border-t-0']" data-test="assign-exercises-items">
        <div v-for="item in items" :key="item.id" class="flex items-center gap-3 py-2.5">
          <ExercisesThumb :exercise="item.exercise" class="h-7 w-12" />
          <span class="min-w-0 flex-1 truncate" :class="LINE">{{ item.exercise?.name }}</span>
          <span class="shrink-0 tabular-nums" :class="HINT">{{ exerciseDoseLabel({ sets: item.sets, reps: item.reps, frequency: null, progressive: item.progressive }, t) }}</span>
        </div>
      </div>
    </div>
    <p :class="HINT">
      {{ mode === 'program'
        ? t('One they already have is not repeated. They get a notification in the app.', 'Si ya tiene alguno, no se repite. Le llega un aviso en la app.')
        : t('It only starts for someone not already following one. They get a notification in the app.', 'Solo empieza si no sigue ya otra. Le llega un aviso en la app.') }}
    </p>
  </div>
</template>
