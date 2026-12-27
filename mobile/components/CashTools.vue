<script setup lang="ts">
import { cashSummaryLines, type CashSummaryInput } from '../../utils/cashSummary'

// The ⋯ of Caja: the week's closes, and the day's summary to share or print.
// The web has both in the cash panels beside its calendar (ListWeekPanel, and
// "Imprimir resumen" in ListCashPanel); a phone has no print dialog of its
// own, so the summary goes out as a one-page PDF through the share sheet,
// which is also where iOS and Android keep Print.
const props = defineProps<{
  /** The day on screen, 'YYYY-MM-DD'. */
  day: string
  /** What that day's summary says; null while there is nothing to say yet. */
  summary: CashSummaryInput | null
  /** "Clínica Demo · Abierta desde 09:02". */
  sub?: string
  note?: string
}>()
const emit = defineEmits<{ openDay: [day: string] }>()

const t = useT()
const { showToast } = useToast()
const { labelFor } = usePaymentMethods()
const weekOpen = ref(false)

async function shareSummary() {
  if (!props.summary) return
  const date = new Date(`${props.day}T12:00:00`).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const title = `${t('Cash close', 'Cierre de caja')} · ${date}`
  const file = summaryPdf({ title, sub: props.sub, rows: cashSummaryLines(props.summary, t, labelFor), note: props.note?.trim() })
  const result = await shareReportFile(file, `${t('cash-close', 'cierre-de-caja')}-${props.day}.pdf`, 'application/pdf', title)
  const said = shareReportMessage(result, t)
  if (said) showToast(said, result.ok ? 'success' : 'error')
}
const items = computed(() => [
  { label: t('Closes of the week', 'Cierres de la semana'), action: () => (weekOpen.value = true), cy: 'cash-week-open' },
  { label: t('Share or print the summary', 'Compartir o imprimir el resumen'), action: shareSummary, disabled: !props.summary, cy: 'cash-share-summary' },
])
</script>

<template>
  <div>
    <UiMenu :name="t('Cash', 'Caja')" :items="items" cy="cash-menu" />
    <Teleport to="body">
      <CashWeekSheet v-if="weekOpen" :day="day" @open-day="(d) => ((weekOpen = false), emit('openDay', d))" @close="weekOpen = false" />
    </Teleport>
  </div>
</template>
