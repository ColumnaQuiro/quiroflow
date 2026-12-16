<script setup lang="ts">
import { HABIT_KINDS, habitKindLabel, newHabit, type HabitKind } from '../../utils/habits'

// «Añadir a mis hábitos» under a reading the clinic sent: the habits the
// clinic linked to it (learn_articles.habits, Ajustes › Lecturas) come
// ticked, and adding them puts them in "Mis hábitos" with their usual
// times, each remembering the reading it came from so the list can link
// back to it. Habits live on this phone only (useHabits), so the portal on
// the web has no such block.
const props = defineProps<{ habits: string[]; title: string; sendId: string }>()

const t = useT()
const { patient } = useIdentity()
const { habits: mine, save } = useHabits(() => patient.value?.id ?? '')
const { preference: lang } = useLang()

const kinds = computed(() => props.habits.filter((k): k is HabitKind => k in HABIT_KINDS))
const already = computed(() => new Set(mine.value.filter((h) => h.readingId === props.sendId).map((h) => h.kind)))
const picked = ref<HabitKind[]>([])
watch(kinds, (k) => (picked.value = [...k]), { immediate: true })
function toggle(k: HabitKind) {
  picked.value = picked.value.includes(k) ? picked.value.filter((x) => x !== k) : [...picked.value, k]
}
const toAdd = computed(() => picked.value.filter((k) => !already.value.has(k)))

const error = ref('')
const added = ref(false)
const adding = ref(false)
async function add() {
  if (!toAdd.value.length) return
  error.value = ''
  adding.value = true
  const fresh = toAdd.value.map((k) => ({ ...newHabit(k, crypto.randomUUID()), readingId: props.sendId, readingTitle: props.title.slice(0, 120) }))
  const r = await save([...mine.value, ...fresh])
  adding.value = false
  if ('error' in r) return (error.value = r.error)
  added.value = true
}
</script>

<template>
  <section v-if="kinds.length" class="flex flex-col gap-3 border-t border-line pt-4" data-cy="reading-habits">
    <div>
      <h2 class="text-[15.5px] font-semibold text-ink-900">{{ t('Add to my habits', 'Añadir a mis hábitos') }}</h2>
      <p class="text-[13px] text-ink-muted">{{ t('Reminders on this phone for what this reading asks of you.', 'Recordatorios en este teléfono para lo que te pide esta lectura.') }}</p>
    </div>
    <div class="flex flex-wrap gap-2">
      <button
        v-for="k in kinds"
        :key="k"
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[14px]"
        :class="already.has(k) || picked.includes(k) ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line bg-surface text-ink-700'"
        :aria-pressed="already.has(k) || picked.includes(k)"
        :disabled="already.has(k)"
        :data-cy="`reading-habit-${k}`"
        @click="toggle(k)"
      >
        <span v-if="already.has(k)" aria-hidden="true">✓</span>{{ habitKindLabel(k, lang) }}
      </button>
    </div>
    <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    <div v-if="added || !toAdd.length" class="flex items-center justify-between gap-3 text-[13.5px]">
      <span class="text-ink-700" data-cy="reading-habits-added">{{ t('In My habits.', 'En Mis hábitos.') }}</span>
      <NuxtLink to="/care/habits" class="text-brand-text">{{ t('See my habits', 'Ver mis hábitos') }} ›</NuxtLink>
    </div>
    <AppButton v-else variant="primary" :disabled="adding" data-cy="reading-habits-add" @click="add">{{ adding ? t('Adding…', 'Añadiendo…') : t('Add to my habits', 'Añadir a mis hábitos') }}</AppButton>
  </section>
</template>
