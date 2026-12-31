<script setup lang="ts">
// The headline numbers of an assessment in one row, hairlines between them.
// Each is also a figure of the "Informe de revisión" PDF (utils/reportPdf
// reads data-pdf-*): `pdfNote` is what the file prints under it when that
// says more than the screen does. Shared with mobile/.
export interface Figure {
  key: string
  label: string
  value: string
  unit?: string
  note?: string
  tone?: 'better' | 'worse' | null
  pdfNote?: string
  cy?: string
  /** On the number itself. */
  valueCy?: string
}
defineProps<{ items: Figure[] }>()
</script>

<template>
  <div class="grid grid-cols-2 gap-x-4 gap-y-5 border-y border-line-divider py-4 md:flex md:gap-0" data-pdf-block="kpis">
    <div v-for="k in items" :key="k.key" class="min-w-0 md:flex-1 md:border-l md:border-line-divider md:px-4 md:first:border-l-0 md:first:pl-0" data-pdf-kpi :data-cy="k.cy">
      <p class="tabular-nums text-[25px] font-semibold leading-tight text-ink-900" data-pdf-value :data-cy="k.valueCy">{{ k.value }}<span v-if="k.unit" class="ml-0.5 text-[13px] font-normal text-ink-muted">{{ k.unit }}</span></p>
      <p class="mt-1 text-[13px] text-ink-900" data-pdf-label>{{ k.label }}</p>
      <p v-if="k.note" class="mt-0.5 text-[12.5px]" :class="k.tone === 'better' ? 'text-success-text' : k.tone === 'worse' ? 'text-danger-text' : 'text-ink-muted'">{{ k.note }}</p>
      <span class="hidden" data-pdf-note>{{ k.pdfNote ?? k.note ?? '' }}</span>
    </div>
  </div>
</template>
