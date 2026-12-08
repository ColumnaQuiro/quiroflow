<script setup lang="ts">
// The patient's type, from the visit's "Mantenimiento ▾" (8 Dec 2026, canvas
// M1): the clinic's types as a list to tick, and "Sin tipo". The web's
// PatientTypesLine is a small menu in the patient column that a phone could
// not reach; this is the same change through the same call
// (usePatientTypes().assign), so a type that brings exercises assigns them
// here as it does there, and taking it away asks whether to end them.
const props = defineProps<{ patientId: string }>()
const emit = defineEmits<{ changed: [names: string[]]; close: [] }>()
const t = useT()
const { showToast } = useToast()
const { ask } = useAppConfirm()
const supabase = useSupabaseClient()
const types = usePatientTypes()
const bump = useState<number>('patientExercisesBump', () => 0)

const mine = ref<string[]>([])
const loading = ref(true)
async function loadMine() {
  const { data } = await supabase.from('patient_type_members').select('type_id').eq('patient_id', props.patientId)
  mine.value = ((data ?? []) as { type_id: string }[]).map((r) => r.type_id)
}
onMounted(async () => {
  await Promise.all([types.load(), loadMine()])
  loading.value = false
})
const choices = computed(() => types.types.value.filter((x) => !x.archived_at || mine.value.includes(x.id)))
const names = () => mine.value.map((id) => types.byId.value.get(id)?.name).filter((x): x is string => !!x)

const busy = ref(false)
async function change(add: string[], remove: string[]) {
  if (busy.value) return
  // Taking away a type that brought exercises: end them too, or keep them.
  let endTypeExercises = true
  const bringing = remove.map((id) => types.byId.value.get(id)).filter((ty) => ty && (ty.exercise_program_id || ty.exercise_schedule_id))
  if (bringing.length) {
    endTypeExercises = await ask({
      title: t('End the exercises it brought?', '¿Terminar también los ejercicios que trajo?'),
      body: t('They stay on the patient’s app unless they are ended.', 'Se quedan en la app del paciente si no se terminan.'),
      confirmLabel: t('End them', 'Terminarlos'),
      cancelLabel: t('Keep them', 'Mantenerlos'),
    })
  }
  busy.value = true
  try {
    const r = await types.assign({ patientIds: [props.patientId] }, { add, remove, endTypeExercises })
    await loadMine()
    bump.value++
    emit('changed', names())
    if (r.exercises) showToast(t(`${r.exercises} exercises assigned`, `${r.exercises} ejercicios asignados`))
  } catch (e) {
    showToast(serverMessage(e) ?? t('The type could not be changed.', 'No se ha podido cambiar el tipo.'), 'error')
  } finally {
    busy.value = false
  }
}
function toggle(id: string) {
  void (mine.value.includes(id) ? change([], [id]) : change([id], []))
}
function clearAll() {
  if (mine.value.length) void change([], [...mine.value])
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="patient-type-sheet" data-no-swipe-back v-backdrop-close="() => emit('close')">
    <div
      v-sheet-drag="() => emit('close')"
      class="flex max-h-[calc(100%-24px)] w-full flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-popover md:max-h-[88%] md:max-w-[480px] md:rounded-[18px]"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Patient type', 'Tipo de paciente')"
    >
      <div class="mx-auto mb-1 mt-2 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <div class="flex shrink-0 items-center gap-2 pl-5 pr-2">
        <h2 class="min-w-0 flex-1 truncate text-[18px] font-semibold tracking-[-0.01em] text-ink-900">{{ t('Patient type', 'Tipo de paciente') }}</h2>
        <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle" :aria-label="t('Close', 'Cerrar')" data-cy="patient-type-close" @click="emit('close')">
          <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg>
        </button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-3 pb-2" style="padding-bottom: max(env(safe-area-inset-bottom), 1rem)">
        <div v-if="loading" class="space-y-2 px-2 pt-2"><UiSkeleton v-for="i in 4" :key="i" class="h-11 w-full rounded-[10px]" /></div>
        <p v-else-if="!choices.length" class="px-2 py-6 text-center text-[14px] text-ink-muted">{{ t('The clinic has no patient types yet. They are created on the web, in Settings.', 'La clínica aún no tiene tipos de paciente. Se crean en la web, en Ajustes.') }}</p>
        <ul v-else role="group" :aria-label="t('Patient type', 'Tipo de paciente')">
          <li v-for="ty in choices" :key="ty.id">
            <button type="button" class="flex min-h-[52px] w-full items-center gap-3 rounded-[12px] px-2.5 text-left active:bg-surface-subtle disabled:opacity-60" :aria-pressed="mine.includes(ty.id)" :disabled="busy" data-cy="patient-type-option" @click="toggle(ty.id)">
              <span class="h-2.5 w-2.5 shrink-0 rounded-full" :style="{ background: PATIENT_TYPE_DOT[ty.color] }" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate text-[16px] text-ink-900">{{ ty.name }}</span>
              <svg v-if="mine.includes(ty.id)" class="h-5 w-5 shrink-0 text-ink-900" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </button>
          </li>
          <li class="mt-1 border-t border-line-row pt-1">
            <button type="button" class="flex min-h-[52px] w-full items-center gap-3 rounded-[12px] px-2.5 text-left active:bg-surface-subtle disabled:opacity-60" :aria-pressed="!mine.length" :disabled="busy || !mine.length" data-cy="patient-type-none" @click="clearAll">
              <span class="min-w-0 flex-1 text-[16px] text-ink-700">{{ t('No type', 'Sin tipo') }}</span>
              <svg v-if="!mine.length" class="h-5 w-5 shrink-0 text-ink-900" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </button>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>
