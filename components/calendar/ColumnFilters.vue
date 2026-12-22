<script setup lang="ts">
// What the grid shows, at the foot of the calendar's left column (canvas
// 4RvjrkfM…, Dec 2026), as PracticeHub keeps it there: who left without
// another visit, and which rooms are on screen.
defineProps<{
  /** Visits on screen whose patient has nothing booked after it. */
  noNextCount: number
  noNext: boolean
  /** The rooms to choose from; empty where there is nothing to choose. */
  rooms: { id: string; name: string; on: boolean }[]
}>()
const emit = defineEmits<{ 'toggle-no-next': []; 'toggle-room': [id: string] }>()
const t = useT()
</script>

<template>
  <section :aria-label="t('What the calendar shows', 'Qué muestra el calendario')" data-cy="column-filters">
    <label class="flex h-[30px] cursor-pointer items-center gap-2.5 rounded-ctlSm px-1 text-[12.5px] text-ink-700 hover:bg-surface-subtle touch:h-11" :title="t('Fades every other visit', 'Atenúa las demás citas')">
      <input type="checkbox" class="h-[15px] w-[15px] shrink-0 accent-ink-900" :checked="noNext" data-cy="filter-no-next" @change="emit('toggle-no-next')" />
      <span class="flex-1 truncate">{{ t('No next visit', 'Sin próxima cita') }}</span>
      <span class="tabular-nums text-[11.5px] text-ink-muted" data-cy="filter-no-next-count">{{ noNextCount }}</span>
    </label>
    <label
      v-for="r in rooms"
      :key="r.id"
      class="flex h-[30px] items-center gap-2.5 rounded-ctlSm px-1 text-[12.5px] text-ink-700 touch:h-11"
      :class="r.on && rooms.filter((x) => x.on).length === 1 ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-surface-subtle'"
      :title="r.on && rooms.filter((x) => x.on).length === 1 ? t('One room has to stay on screen', 'Tiene que quedar una sala a la vista') : undefined"
    >
      <input type="checkbox" class="h-[15px] w-[15px] shrink-0 accent-ink-900" :checked="r.on" :disabled="r.on && rooms.filter((x) => x.on).length === 1" :data-room="r.name" data-cy="filter-room" @change="emit('toggle-room', r.id)" />
      <span class="flex-1 truncate">{{ r.name }}</span>
    </label>
  </section>
</template>
