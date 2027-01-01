<script setup lang="ts">
import { careStreak, dayOf } from '../../utils/careStreak'
import { readCareActivity } from '../../utils/careActivity'

// How the patient is doing at home, on the record under "Ejercicios en
// casa": the streak their app shows them (Cuidarme, utils/careStreak.ts),
// the days this month, and habit ticks this week. Counted from home
// exercises and habit check-ins alike; never the habits' times or places,
// which stay on the patient's phone. Nothing at all until there is something.
const props = defineProps<{ patientId: string; /** Something follows on the same line. */ followed?: boolean }>()

const t = useT()
const supabase = useSupabaseClient()
const active = ref<Set<string>>(new Set())
const habitsThisWeek = ref(0)
async function load() {
  const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString()
  const { days, habitTicks } = await readCareActivity(supabase, props.patientId)
  active.value = days
  habitsThisWeek.value = habitTicks.filter((r) => r.doneAt >= weekAgo).length
}
watch(() => props.patientId, load, { immediate: true })

const today = computed(() => dayOf(new Date()))
const streak = computed(() => careStreak(active.value, today.value))
const month = computed(() => {
  const prefix = today.value.slice(0, 7)
  const done = [...active.value].filter((d) => d.startsWith(prefix)).length
  return { done, of: Number(today.value.slice(8)) }
})
const line = computed(() =>
  [
    streak.value.current ? t(`${streak.value.current}-day streak`, `Racha de ${streak.value.current} días`) : null,
    month.value.of === 1 ? t(`${month.value.done} of 1 day this month`, `${month.value.done} de 1 día este mes`) : t(`${month.value.done} of ${month.value.of} days this month`, `${month.value.done} de ${month.value.of} días este mes`),
    habitsThisWeek.value ? t(`${habitsThisWeek.value} habits ticked this week`, `${habitsThisWeek.value} hábitos marcados esta semana`) : null,
  ]
    .filter(Boolean)
    .join(' · '),
)
</script>

<template>
  <span v-if="active.size" data-cy="care-consistency">{{ line }}{{ followed ? ' ·' : '' }}</span>
</template>
