<script setup lang="ts">
import { normalizeSearchTerm } from '../../utils/searchText'
import type { PickableExercise } from '../../utils/exerciseLibrary'

// "+ Ejercicio": a search over the library, in place, that stays open so
// several go in one after another. With `programs`, a second link puts in a
// whole programme with its doses.
const props = defineProps<{
  exercises: PickableExercise[]
  /** Already in the list: shown, not offered again. */
  taken: string[]
  programs?: { id: string; name: string }[]
  label?: string
  cy: string
}>()
const emit = defineEmits<{ pick: [id: string]; program: [id: string] }>()

const t = useT()
const open = ref<'' | 'exercise' | 'program'>('')
const query = ref('')
const search = ref<HTMLElement | null>(null)
const matches = (name: string) => normalizeSearchTerm(name).includes(normalizeSearchTerm(query.value.trim()))
const found = computed(() => props.exercises.filter((e) => !e.archived_at && matches(e.name)))
function toggle(what: 'exercise' | 'program') {
  open.value = open.value === what ? '' : what
  query.value = ''
  if (open.value) nextTick(() => search.value?.querySelector('input')?.focus())
}
function pickProgram(id: string) {
  emit('program', id)
  open.value = ''
}
</script>

<template>
  <div class="py-2" @keydown.esc="open && ($event.stopPropagation(), (open = ''))">
    <div class="flex items-center gap-2.5 text-[13px]">
      <UiBtn variant="link" tone="ink" class="!no-underline" :aria-expanded="open === 'exercise'" :data-cy="`${cy}-add`" @click="toggle('exercise')"><span aria-hidden="true">+</span> {{ label ?? t('Exercise', 'Ejercicio') }}</UiBtn>
      <template v-if="programs?.length">
        <span class="h-3 w-px bg-line" aria-hidden="true" />
        <UiBtn variant="link" tone="ink" class="!no-underline" :aria-expanded="open === 'program'" :data-cy="`${cy}-program`" @click="toggle('program')">{{ t('A programme', 'Un programa') }}</UiBtn>
      </template>
    </div>
    <div v-if="open === 'exercise'" ref="search" class="mt-2 rounded-ctl border border-line p-2" :data-cy="`${cy}-picker`">
      <ExercisesListSearch v-model="query" wide :placeholder="t('Search the library', 'Buscar en la biblioteca')" :data-cy="`${cy}-search`" />
      <ul class="mt-1 max-h-[264px] overflow-y-auto">
        <li v-for="e in found" :key="e.id">
          <button type="button" class="flex h-10 w-full items-center gap-3 rounded-ctl px-1.5 text-left text-[13px] text-ink-900 outline-none hover:bg-surface-subtle focus-visible:shadow-focus disabled:text-ink-muted" :disabled="taken.includes(e.id)" :data-cy="`${cy}-option`" @click="emit('pick', e.id)">
            <ExercisesThumb :exercise="e" class="h-6 w-10" />
            <span class="min-w-0 flex-1 truncate">{{ e.name }}</span>
            <span v-if="taken.includes(e.id)" class="pr-1 text-[12.5px]" aria-hidden="true">✓</span>
          </button>
        </li>
      </ul>
      <p v-if="!found.length" class="px-1.5 py-3 text-[13px] text-ink-muted">{{ t('No exercise matches.', 'Ningún ejercicio coincide.') }}</p>
    </div>
    <ul v-else-if="open === 'program'" class="mt-2 max-h-[264px] overflow-y-auto rounded-ctl border border-line p-1.5" :data-cy="`${cy}-programs`">
      <li v-for="p in programs" :key="p.id">
        <button type="button" class="flex h-9 w-full items-center rounded-ctl px-2 text-left text-[13px] text-ink-900 outline-none hover:bg-surface-subtle focus-visible:shadow-focus touch:h-11" :data-cy="`${cy}-program-option`" @click="pickProgram(p.id)">{{ p.name }}</button>
      </li>
    </ul>
  </div>
</template>
