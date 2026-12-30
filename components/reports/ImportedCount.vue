<script setup lang="ts">
import type { ImportedBlockSummary } from '~/utils/importedInvoices'

// "312 facturas · 4 sin PDF original": the small print beside an imported
// block's total, the same on Facturas emitidas and on Gestoría.
const props = defineProps<{ block: ImportedBlockSummary }>()
const t = useT()
const { countLine } = useImportedLabels()
const parts = computed(() => {
  const b = props.block
  return [
    countLine(b),
    b.refunds ? t(`refunds subtracted: ${b.refunds}`, `devoluciones restadas: ${b.refunds}`) : '',
    b.withoutOriginal ? t(`${b.withoutOriginal} without the original PDF`, `${b.withoutOriginal} sin PDF original`) : '',
    b.unread ? t(`${b.unread} could not be read and are in no total`, `${b.unread} no se han podido leer y no están en el total`) : '',
  ].filter(Boolean)
})
</script>

<template>
  <span>{{ parts.join(' · ') }}</span>
</template>
