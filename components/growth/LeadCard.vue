<script setup lang="ts">
import type { GrowthLead } from '~/composables/useGrowthLeads'

defineProps<{ lead: GrowthLead; dragging?: boolean }>()
defineEmits<{ open: []; dragstart: []; dragend: [] }>()
</script>

<template>
  <!-- A button, not a div with @click: the board is a list of records that
  open a drawer, and the keyboard has to reach them. draggable coexists with
  that -- pointer users drag between stages, keyboard users use the stage
  selector inside the drawer. -->
  <button
    type="button"
    draggable="true"
    data-test="lead-card"
    class="flex w-full flex-col gap-1 rounded-ctl border bg-surface px-2.5 py-2 text-left transition-opacity hover:border-line-controlHover focus-visible:outline-none focus-visible:shadow-focus"
    :class="dragging ? 'border-line-controlHover opacity-40' : 'border-line'"
    @click="$emit('open')"
    @dragstart="$emit('dragstart')"
    @dragend="$emit('dragend')"
  >
    <!-- On white, a hairline and no shadow (canvas MxDXfys64T6RGM8rmFAVMe):
    the name, then where it came from and how long it has sat here. Whether
    the AI receptionist is talking to them is the Inbox's to show. -->
    <span class="min-w-0 truncate text-[13px] text-ink-900"><span class="pii">{{ lead.name }}</span></span>
    <span class="text-[12px] leading-snug text-ink-muted">{{ lead.source }} · {{ lead.timeInStage }}</span>
    <span v-if="lead.appointment" class="text-[12px] leading-snug text-ink-700">{{ lead.appointment }}</span>
  </button>
</template>
