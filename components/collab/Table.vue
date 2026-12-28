<script setup lang="ts">
// A table of figures: the first column names the row, the rest are numbers.
defineProps<{ head: string[]; rows: { key: string; cells: string[]; selected?: boolean }[]; total?: string[]; selectable?: boolean; label: string; cy?: string }>()
const emit = defineEmits<{ select: [key: string] }>()
</script>

<template>
  <div class="overflow-x-auto" data-pdf-block>
    <table class="w-full text-[14px] tabular-nums" :style="{ minWidth: `${Math.max(320, head.length * 105)}px` }" :aria-label="label" :data-cy="cy">
      <thead>
        <tr class="border-b border-line">
          <th v-for="(h, i) in head" :key="h" scope="col" class="py-2.5 text-[13px] font-normal text-ink-muted" :class="[i ? 'text-right' : 'text-left', i < head.length - 1 ? 'pr-3' : '']">{{ h }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.key" class="border-b border-line-divider" :data-cy="cy ? `${cy}-row` : undefined">
          <th scope="row" class="py-2.5 pr-3 text-left font-normal text-ink-900">
            <button v-if="selectable" type="button" class="rounded-ctlSm text-left outline-none hover:underline focus-visible:shadow-focus touch:min-h-[44px]" :class="r.selected ? 'font-semibold' : ''" :aria-pressed="!!r.selected" @click="emit('select', r.key)">{{ r.cells[0] }}</button>
            <template v-else>{{ r.cells[0] }}</template>
          </th>
          <td v-for="(c, i) in r.cells.slice(1)" :key="i" class="whitespace-nowrap py-2.5 text-right text-ink-700" :class="i < head.length - 2 ? 'pr-3' : ''">{{ c }}</td>
        </tr>
      </tbody>
      <tfoot v-if="total">
        <tr class="font-semibold text-ink-900">
          <th scope="row" class="py-3 pr-3 text-left font-semibold">{{ total[0] }}</th>
          <td v-for="(c, i) in total.slice(1)" :key="i" class="whitespace-nowrap py-3 text-right" :class="i < head.length - 2 ? 'pr-3' : ''">{{ c }}</td>
        </tr>
      </tfoot>
    </table>
  </div>
</template>
