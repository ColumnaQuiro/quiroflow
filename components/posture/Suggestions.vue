<script setup lang="ts">
import { exerciseCatalogItem } from '../../utils/exerciseCatalog'
import type { ExerciseSuggestion } from '../../utils/postureSuggestions'

// "Ejercicios sugeridos" under a posture or squat assessment on the record:
// what the measurements suggest (utils/postureSuggestions.ts), as exercises
// from QuiroFlow's starter catalogue, ticked by default. "Asignar" adds the
// ones ticked to the clinic's library if it does not have them yet
// (useExerciseCatalog) and gives them to the patient with the catalogue's
// dose (useStaffExercises.assignProgram) -- one push to their app for the
// lot. One they already have is shown as such and skipped.
//
// Nothing is sent without the practitioner pressing the button. Shared with
// the staff app, which has no web account store: the account and who is
// assigning are read here.
const props = defineProps<{ patientId: string; suggestions: ExerciseSuggestion[] }>()

const t = useT()
const supabase = useSupabaseClient()
const { showToast } = useToast()
const catalog = useExerciseCatalog()
const accountId = ref<string | null>(null)
const teamMemberId = ref<string | null>(null)
const exercises = useStaffExercises({ accountId: () => accountId.value, patientId: () => props.patientId, teamMemberId: () => teamMemberId.value })

onMounted(async () => {
  const { data: p } = await supabase.from('patients').select('account_id').eq('id', props.patientId).maybeSingle()
  accountId.value = (p as { account_id: string } | null)?.account_id ?? null
  const { data: auth } = await supabase.auth.getUser()
  if (accountId.value && auth.user) {
    const { data: tm } = await supabase.from('team_members').select('id').eq('account_id', accountId.value).eq('user_id', auth.user.id).maybeSingle()
    teamMemberId.value = (tm as { id: string } | null)?.id ?? null
  }
})

const has = computed(() => new Set(exercises.assigned.value.map((a) => a.exercises?.starter_key).filter(Boolean) as string[]))
const off = ref<Set<string>>(new Set())
const picked = computed(() => [...new Set(props.suggestions.flatMap((s) => s.slugs))].filter((slug) => !has.value.has(slug) && !off.value.has(slug)))
function toggle(slug: string) {
  const next = new Set(off.value)
  if (next.has(slug)) next.delete(slug)
  else next.add(slug)
  off.value = next
}
const name = (slug: string) => {
  const item = exerciseCatalogItem(slug)
  return item ? t(item.name.en, item.name.es) : slug
}
const num = (n: number) => n.toLocaleString(t('en-GB', 'es-ES'), { maximumFractionDigits: 1 })

const busy = ref(false)
async function assign() {
  if (!accountId.value || !picked.value.length) return
  busy.value = true
  try {
    const items = []
    for (const slug of picked.value) {
      const id = await catalog.addToLibrary(accountId.value, slug, teamMemberId.value)
      const item = exerciseCatalogItem(slug)
      if (!id || !item) throw new Error(slug)
      items.push({ exercise_id: id, ...catalog.dose(item), notes: null })
    }
    const result = await exercises.assignProgram(items)
    if (!result) throw new Error('assign')
    // The record's own exercise list catches up (useStaffExercises watches it).
    useState<number>('patientExercisesBump', () => 0).value++
    showToast(t(`${result.added} exercises given. The patient has them in their app.`, `${result.added} ejercicios asignados. El paciente ya los tiene en su app.`), 'success')
  } catch {
    showToast(t('Could not assign them. Try again.', 'No se han podido asignar. Inténtalo de nuevo.'), 'error')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section v-if="suggestions.length" class="flex flex-col" data-pdf-skip data-cy="posture-suggestions">
    <div class="flex items-center gap-3 border-b border-line-divider pb-3">
      <h4 class="text-[15px] font-medium text-ink-900">{{ t('Suggested exercises', 'Ejercicios sugeridos') }}</h4>
      <UiInfoTip :text="t('From what was measured. Tick what to give; you decide.', 'Según lo medido. Marca los que quieras darle; decides tú.')" class="-ml-2" />
      <span class="flex-1" />
      <UiBtn :disabled="busy || !picked.length || !accountId" data-cy="posture-suggestions-assign" @click="assign">{{ busy ? t('Assigning…', 'Asignando…') : t(`Assign ${picked.length}`, `Asignar ${picked.length}`) }}</UiBtn>
    </div>
    <ul class="flex flex-col">
      <li v-for="s in suggestions" :key="s.key" :data-cy="`posture-suggestion-${s.key}`">
        <label
          v-for="slug in s.slugs"
          :key="slug"
          class="grid min-h-11 grid-cols-[16px_minmax(0,1fr)] items-center gap-x-3 border-b border-line-divider py-2.5 text-[13.5px] sm:grid-cols-[16px_minmax(0,1fr)_minmax(0,1fr)]"
          :data-cy="`posture-suggestion-exercise-${slug}`"
        >
          <input type="checkbox" class="size-4 accent-ink-900" :checked="!has.has(slug) && !off.has(slug)" :disabled="has.has(slug)" @change="toggle(slug)" />
          <span :class="has.has(slug) ? 'text-ink-muted' : 'text-ink-900'">{{ name(slug) }}<template v-if="has.has(slug)"> · {{ t('already has it', 'ya lo tiene') }}</template></span>
          <span class="col-start-2 text-[12.5px] text-ink-muted sm:col-start-3 sm:text-[13.5px]">{{ t(s.finding.en, s.finding.es) }} · <span class="tabular-nums">{{ num(s.value) }}{{ s.unit === '°' ? '°' : ` ${s.unit}` }}</span></span>
        </label>
      </li>
    </ul>
  </section>
</template>
