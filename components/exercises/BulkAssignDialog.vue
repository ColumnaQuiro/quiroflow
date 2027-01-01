<script setup lang="ts">
import type { PatientSelection } from '~/composables/usePatientTypes'
import { normalizeSearchTerm } from '~/utils/searchText'
import { exerciseDoseLabel } from '~/utils/exerciseDose'

// "Assign exercises" for many patients at once: a programme, loose
// exercises from the library, or a schedule by visit. Before anything is
// written it says what will not happen the way one expects: who has no app
// (and so will not see them), who already has some (skipped, not doubled),
// and, for a schedule, who already follows one (left as it is).
const props = defineProps<{ selection: PatientSelection; count: number }>()
const emit = defineEmits<{ done: [summary: string]; cancel: [] }>()
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()

const mode = ref<'program' | 'exercises' | 'schedule'>('program')
const programs = useExercisePrograms({ accountId: () => store.accountId })
const schedules = useExerciseSchedules({ accountId: () => store.accountId })
interface LibraryRow { id: string; name: string; media_path: string | null; starter_key: string | null; media_url: string | null }
const library = ref<LibraryRow[]>([])
onMounted(async () => {
  programs.load()
  schedules.load()
  const { data } = await supabase.from('exercises').select('id, name, media_path, starter_key, media_url').is('archived_at', null).order('name')
  library.value = (data ?? []) as LibraryRow[]
})

const programId = ref('')
const scheduleId = ref('')
const picked = ref<string[]>([])
const query = ref('')
const notify = ref(true)
const busy = ref(false)
const error = ref('')

const program = computed(() => programs.programs.value.find((p) => p.id === programId.value) ?? null)
const shownLibrary = computed(() => {
  const q = normalizeSearchTerm(query.value)
  return q ? library.value.filter((e) => normalizeSearchTerm(e.name).includes(q)) : library.value
})
function togglePick(id: string) {
  picked.value = picked.value.includes(id) ? picked.value.filter((x) => x !== id) : [...picked.value, id]
}

const items = computed(() => {
  if (mode.value === 'program') {
    return (program.value?.exercise_program_items ?? [])
      .filter((i) => !i.exercises?.archived_at)
      .map((i) => ({ exercise_id: i.exercise_id, sets: i.sets, reps: i.reps, frequency: i.frequency, notes: i.notes, progressive: !!i.progressive }))
  }
  if (mode.value === 'exercises') return picked.value.map((id) => ({ exercise_id: id, sets: null, reps: null, frequency: null, notes: null, progressive: false }))
  return []
})
const ready = computed(() => (mode.value === 'schedule' ? !!scheduleId.value : items.value.length > 0))

// The preview, asked again whenever what is chosen changes.
const preview = ref<{ patients: number; without_app: number; already_have: number; with_schedule: number } | null>(null)
const who = computed(() =>
  'patientIds' in props.selection
    ? { p_patient_ids: props.selection.patientIds, p_filters: null, p_clinic_id: null }
    : { p_patient_ids: null, p_filters: props.selection.filters, p_clinic_id: props.selection.clinicId },
)
watch(
  () => [mode.value, items.value.map((i) => i.exercise_id).join(',')],
  async () => {
    if (!store.accountId) return
    const { data } = await supabase.rpc('assign_exercises_preview', {
      p_account_id: store.accountId,
      ...(who.value as Record<string, unknown>),
      p_exercise_ids: items.value.map((i) => i.exercise_id),
    } as never)
    preview.value = (data as typeof preview.value) ?? null
  },
  { immediate: true },
)

// What will not happen the way one expects, in one line.
const notes = computed(() => {
  const p = preview.value
  if (!p || !ready.value) return []
  const out: string[] = []
  if (mode.value !== 'schedule' && p.already_have > 0) {
    out.push(p.already_have === 1 ? t('1 already has some of these: they are not doubled.', '1 ya tiene alguno: no se duplica.') : t(`${p.already_have} already have some of these: they are not doubled.`, `${p.already_have} ya tienen alguno: no se duplica.`))
  }
  if (mode.value === 'schedule' && p.with_schedule > 0) {
    out.push(p.with_schedule === 1 ? t('1 already follows a schedule and keeps it.', '1 ya sigue una pauta y la conserva.') : t(`${p.with_schedule} already follow a schedule and keep it.`, `${p.with_schedule} ya siguen una pauta y la conservan.`))
  }
  if (p.without_app > 0) out.push(p.without_app === 1 ? t('1 does not use the app yet.', '1 no usa la app todavía.') : t(`${p.without_app} do not use the app yet.`, `${p.without_app} no usan la app todavía.`))
  return out
})
const MODES = computed(() => [
  { key: 'program' as const, label: t('Programme', 'Programa') },
  { key: 'exercises' as const, label: t('Single exercises', 'Ejercicios sueltos') },
  { key: 'schedule' as const, label: t('Schedule by visit', 'Pauta por visita') },
])

const patientsLabel = computed(() => (props.count === 1 ? t('1 patient', '1 paciente') : t(`${props.count} patients`, `${props.count} pacientes`)))

async function confirm() {
  if (!ready.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const r = await useStaffFetch<{ patients: number; patientsGiven: number; exercises: number; started: number; skipped: number }>('/api/exercises/bulk-assign', {
      method: 'POST',
      body: {
        ...props.selection,
        items: mode.value === 'schedule' ? [] : items.value,
        scheduleId: mode.value === 'schedule' ? scheduleId.value : null,
        notify: notify.value,
      },
    })
    const summary =
      mode.value === 'schedule'
        ? t(`Schedule started for ${r.started} · ${r.skipped} already had one`, `Pauta iniciada a ${r.started} · ${r.skipped} ya tenían una`)
        : t(`${r.exercises} exercises assigned to ${r.patientsGiven} patients`, `${r.exercises} ejercicios asignados a ${r.patientsGiven} pacientes`)
    emit('done', summary)
  } catch (e) {
    error.value = serverMessage(e) ?? t("Couldn't assign them. Try again.", 'No se han podido asignar. Inténtalo de nuevo.')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiModal :title="t(`Assign exercises to ${patientsLabel}`, `Asignar ejercicios a ${patientsLabel}`)" :busy="busy" data-cy="bulk-assign-dialog" @close="emit('cancel')">
    <div role="tablist" :aria-label="t('What to assign', 'Qué asignar')" class="-mt-1 flex gap-5 border-b border-line">
      <button
        v-for="m in MODES"
        :key="m.key"
        type="button"
        role="tab"
        :aria-selected="mode === m.key"
        class="-mb-px h-[38px] border-b-2 text-[13px] outline-none focus-visible:shadow-focus touch:h-11"
        :class="mode === m.key ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
        :data-cy="`bulk-assign-mode-${m.key}`"
        @click="mode = m.key"
      >
        {{ m.label }}
      </button>
    </div>

    <div class="pt-4">
      <template v-if="mode === 'program'">
        <UiSelect v-model="programId" class="w-full" :aria-label="t('Programme', 'Programa')" data-cy="bulk-assign-program">
          <option value="">{{ t('Choose a programme…', 'Elige un programa…') }}</option>
          <option v-for="p in programs.programs.value" :key="p.id" :value="p.id">{{ p.name }}</option>
        </UiSelect>
        <ul v-if="program" class="mt-2">
          <li v-for="i in program.exercise_program_items" :key="i.exercise_id" class="flex h-[46px] items-center gap-3 border-b border-line-row text-[13px] text-ink-800" :class="i.exercises?.archived_at && 'opacity-50'">
            <ExercisesThumb :exercise="i.exercises" class="h-[27px] w-12" />
            <span class="min-w-0 flex-1 truncate">{{ i.exercises?.name }}</span>
            <span class="shrink-0 text-ink-muted">{{ i.exercises?.archived_at ? t('Archived', 'Archivado') : exerciseDoseLabel(i, t) }}</span>
          </li>
        </ul>
        <p v-if="programs.programs.value.length === 0 && !programs.loading.value" class="mt-3 text-[13px] text-ink-muted">{{ t('No programmes yet. Make one in the Library tab.', 'Aún no hay programas. Crea uno en la pestaña Biblioteca.') }}</p>
      </template>

      <template v-else-if="mode === 'exercises'">
        <UiInput v-model="query" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" class="w-full" :placeholder="t('Search the library', 'Buscar en la biblioteca')" data-cy="bulk-assign-search" />
        <ul class="mt-2 max-h-[276px] overflow-y-auto">
          <li v-for="e in shownLibrary" :key="e.id">
            <label class="flex h-[46px] cursor-pointer items-center gap-3 border-b border-line-row text-[13px] text-ink-800">
              <input type="checkbox" class="h-[15px] w-[15px] accent-ink-900" :checked="picked.includes(e.id)" data-cy="bulk-assign-exercise" @change="togglePick(e.id)" />
              <ExercisesThumb :exercise="e" class="h-[27px] w-12" />
              <span class="min-w-0 flex-1 truncate">{{ e.name }}</span>
            </label>
          </li>
        </ul>
        <p class="mt-3 text-[12.5px] text-ink-muted">{{ t('Assigned without a fixed dose; adjust it on each record if needed.', 'Se asignan sin dosis fija; ajústala en cada ficha si hace falta.') }}</p>
      </template>

      <template v-else>
        <UiSelect v-model="scheduleId" class="w-full" :aria-label="t('Schedule', 'Pauta')" data-cy="bulk-assign-schedule">
          <option value="">{{ t('Choose a schedule…', 'Elige una pauta…') }}</option>
          <option v-for="s in schedules.templates.value" :key="s.id" :value="s.id">{{ s.name }}</option>
        </UiSelect>
        <p class="mt-3 text-[12.5px] text-ink-muted">{{ t("Counts visits from the start of each patient's latest care plan, or from today.", 'Cuenta las visitas desde el inicio del último plan de cada paciente, o desde hoy.') }}</p>
      </template>

      <p v-if="notes.length" class="mt-3.5 flex items-start gap-2 text-[13px] text-ink-800" data-cy="bulk-assign-preview">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true" class="mt-0.5 h-4 w-4 shrink-0 text-ink-900"><circle cx="8" cy="8" r="6" /><path d="M8 4.9v3.6M8 10.9v.1" /></svg>
        <span>{{ notes.join(' ') }}</span>
      </p>
      <label class="mt-3 flex items-center gap-2 text-[13px] text-ink-900 touch:min-h-11">
        <input v-model="notify" type="checkbox" class="h-[15px] w-[15px] accent-ink-900" data-cy="bulk-assign-notify" />
        {{ t('Tell them with a notification in the app', 'Avisar con una notificación en la app') }}
      </label>
      <p v-if="error" role="alert" class="mt-2 text-[12.5px] text-danger-text">{{ error }}</p>
    </div>

    <template #footer>
      <UiBtn variant="ghost" :disabled="busy" @click="emit('cancel')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :disabled="!ready" :loading="busy" data-cy="bulk-assign-confirm" @click="confirm">{{ t(`Assign to ${count}`, `Asignar a ${count}`) }}</UiBtn>
    </template>
  </UiModal>
</template>
