<script setup lang="ts">
// "Tipo de paciente" in Mi Día's patient column: the patient's types as
// plain text and "Cambiar", a menu of the clinic's types to give or take
// away. Giving and taking go through usePatientTypes().assign, the same as
// the record's banner (PatientsTypesInline), so a type that brings exercises
// assigns its programme as it does there, and taking one away asks whether
// to end what it brought.
const props = defineProps<{ patientId: string; canEdit: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const t = useT()
const { showToast } = useToast()
const supabase = useSupabaseClient()
const types = usePatientTypes()
const bump = useState<number>('patientExercisesBump', () => 0)

const mine = ref<string[]>([])
async function loadMine() {
  const { data } = await supabase.from('patient_type_members').select('type_id').eq('patient_id', props.patientId)
  mine.value = ((data ?? []) as { type_id: string }[]).map((r) => r.type_id)
}
onMounted(() => Promise.all([types.load(), loadMine()]))
watch(() => props.patientId, loadMine)

const names = computed(() => mine.value.map((id) => types.byId.value.get(id)?.name).filter((x): x is string => !!x))
const choices = computed(() => types.types.value.filter((x) => !x.archived_at || mine.value.includes(x.id)))

const open = ref(false)
const busy = ref(false)
const removing = ref<{ id: string; name: string } | null>(null)
const endExercises = ref(true)

async function change(add: string[], remove: string[], endTypeExercises = true) {
  busy.value = true
  try {
    const r = await types.assign({ patientIds: [props.patientId] }, { add, remove, endTypeExercises })
    await loadMine()
    bump.value++
    emit('changed')
    if (r.exercises) showToast(t(`${r.exercises} exercises assigned`, `${r.exercises} ejercicios asignados`))
  } catch (e) {
    showToast(serverMessage(e) ?? t('The type could not be changed.', 'No se ha podido cambiar el tipo.'), 'error')
  } finally {
    busy.value = false
  }
}
function toggle(id: string) {
  open.value = false
  if (!mine.value.includes(id)) return void change([id], [])
  const ty = types.byId.value.get(id)
  if (!ty?.exercise_program_id && !ty?.exercise_schedule_id) return void change([], [id])
  endExercises.value = true
  removing.value = { id, name: ty.name }
}
async function confirmRemove() {
  if (!removing.value) return
  await change([], [removing.value.id], endExercises.value)
  removing.value = null
}

const menu = ref<HTMLElement | null>(null)
function closeOutside(e: MouseEvent) {
  if (menu.value && !menu.value.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('click', closeOutside))
onUnmounted(() => document.removeEventListener('click', closeOutside))
</script>

<template>
  <section class="flex flex-col gap-2 border-t border-line pt-[18px]" data-cy="rail-types">
    <div ref="menu" class="relative flex items-baseline">
      <h3 class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted2">{{ t('Patient type', 'Tipo de paciente') }}</h3>
      <button
        v-if="canEdit && choices.length"
        type="button"
        class="ml-auto text-[12px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900 disabled:opacity-50"
        :aria-expanded="open"
        :disabled="busy"
        data-cy="rail-types-change"
        @click="open = !open"
      >{{ t('Change', 'Cambiar') }}</button>
      <div v-if="open" class="absolute right-0 top-full z-30 mt-1 min-w-[220px] rounded-ctl border border-line bg-surface py-1 shadow-popover" role="menu">
        <button
          v-for="ty in choices"
          :key="ty.id"
          type="button"
          role="menuitemcheckbox"
          :aria-checked="mine.includes(ty.id)"
          class="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-ink-700 hover:bg-surface-subtle"
          data-cy="rail-types-option"
          @click="toggle(ty.id)"
        >
          <svg class="h-3.5 w-3.5 shrink-0" :class="mine.includes(ty.id) ? 'text-ink-900' : 'text-transparent'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span class="min-w-0 flex-1 truncate">{{ ty.name }}</span>
          <span v-if="ty.exercise_program_id || ty.exercise_schedule_id" class="shrink-0 text-[11px] text-ink-faint">{{ t('brings exercises', 'trae ejercicios') }}</span>
        </button>
      </div>
    </div>
    <p class="text-[13.5px]" :class="names.length ? 'text-ink-900' : 'text-ink-muted2'" data-cy="rail-types-names">{{ names.length ? names.join(', ') : t('None', 'Ninguno') }}</p>

    <UiConfirmDialog
      v-if="removing"
      :title="t(`Take away “${removing.name}”?`, `¿Quitar «${removing.name}»?`)"
      :confirm-label="t('Take it away', 'Quitar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="busy"
      @confirm="confirmRemove"
      @cancel="removing = null"
    >
      <label class="flex items-start gap-2 text-[13px] text-ink-700">
        <input v-model="endExercises" type="checkbox" class="mt-0.5 h-4 w-4 accent-brand" />
        <span>
          {{ t('Also end the exercises this type brought', 'Finalizar también los ejercicios que trajo este tipo') }}
          <span class="block text-[12px] text-ink-faint">{{ t('Exercises added by hand stay.', 'Los añadidos a mano se quedan.') }}</span>
        </span>
      </label>
    </UiConfirmDialog>
  </section>
</template>
