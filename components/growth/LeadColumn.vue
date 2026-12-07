<script setup lang="ts">
import type { GrowthLead, GrowthLeadColumn } from '~/composables/useGrowthLeads'

defineProps<{
  column: GrowthLeadColumn
  draggingId: string | null
  /** True while a card is hovering this column, to show the drop slot. */
  dropTarget: boolean
}>()

const emit = defineEmits<{
  open: [lead: GrowthLead]
  dragstart: [lead: GrowthLead]
  dragend: []
  dragenter: []
  drop: []
  /** Draw every card in this stage, not just the first 25. */
  more: []
}>()

const t = useT()

// dragover must be prevented on every move or the browser refuses the drop --
// the default action for a dragover is "this is not a drop target".
function onDragOver(e: DragEvent) {
  e.preventDefault()
  emit('dragenter')
}
</script>

<template>
  <section
    class="flex w-[200px] shrink-0 flex-col gap-2"
    :data-test="`lead-column-${column.key}`"
    @dragover="onDragOver"
    @drop.prevent="emit('drop')"
  >
    <header class="flex items-baseline gap-1.5 border-b border-line px-0.5 pb-1.5">
      <h2 class="text-[13px] font-semibold text-ink-900">{{ column.title }}</h2>
      <span data-test="lead-count" class="tabular-nums text-[12px] text-ink-muted">{{ column.count }}</span>
      <span class="ml-auto tabular-nums text-[11.5px] text-ink-faint">{{ column.value }}</span>
    </header>

    <div class="flex min-h-[80px] flex-col gap-2">
      <div
        v-if="column.emptyTitle && !column.cards.length"
        class="flex flex-col gap-1 px-0.5 py-2"
      >
        <span class="text-[12px] text-ink-muted">{{ column.emptyTitle }}</span>
        <span class="text-[12px] text-ink-faint">{{ column.emptyDetail }}</span>
      </div>

      <!-- The slot a dropped card will land in. Only while something is
      actually over this column, so the board isn't full of dashed boxes. -->
      <div v-if="dropTarget" class="h-[56px] rounded-ctl border border-dashed border-line-controlHover bg-surface-subtle" />

      <GrowthLeadCard
        v-for="lead in column.cards"
        :key="lead.id"
        :lead="lead"
        :dragging="draggingId === lead.id"
        @open="emit('open', lead)"
        @dragstart="emit('dragstart', lead)"
        @dragend="emit('dragend')"
      />

      <!-- A button, not a caption: the cards past the first 25 were simply
      unreachable from the board. -->
      <button
        v-if="column.hidden"
        type="button"
        class="px-0.5 py-1 text-left text-[12px] font-normal text-ink-700 underline decoration-line-control underline-offset-[3px] hover:text-ink-900"
        data-test="lead-column-more"
        @click="emit('more')"
      >{{ t(`Show ${column.hidden} more`, `Ver ${column.hidden} más`) }}</button>
    </div>
  </section>
</template>
