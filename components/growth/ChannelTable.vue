<script setup lang="ts">
import type { GrowthChannelRow } from '~/utils/growthDashboard'

const props = defineProps<{ rows: GrowthChannelRow[]; totals: GrowthChannelRow }>()
const emit = defineEmits<{ saveSpend: [channel: string, amountCents: number | null] }>()

const t = useT()

// Only for a clinic with an ad account connected: for anyone else it would be
// a column of dashes. It is the platform's own count and rarely matches
// Booked, which is the clinic's; the heading says whose it is.
const showAdConversions = computed(() => props.rows.some((row) => row.adConversions !== null))
const { showToast } = useToast()

// Spend is the one column on this table the clinic can type. Google Ads and
// Meta fill it in once connected (Settings › Integrations); for any other
// channel, or without a connection, this cell is where the three cost figures
// come from -- and typing in the row you are already reading beats a separate
// settings screen that has to be found first.
const editing = ref<string | null>(null)
const draft = ref('')
const saving = ref<string | null>(null)

function startEditing(row: GrowthChannelRow) {
  editing.value = row.channel
  // Euros, because that is the unit an owner thinks in; cents are this
  // file's problem, not theirs.
  draft.value = row.spendCents === null ? '' : (row.spendCents / 100).toFixed(2).replace(/\.00$/, '')
}

async function commit(channel: string) {
  const raw = draft.value.trim().replace(',', '.')
  editing.value = null

  // Empty clears it, which is not the same as zero: "we did not spend here"
  // and "we have not said" are different answers, and only the second should
  // leave the cost columns blank.
  const amountCents = raw === '' ? null : Math.round(Number(raw) * 100)
  if (amountCents !== null && (!Number.isFinite(amountCents) || amountCents < 0)) {
    // Said, rather than the box closing as if it had saved.
    showToast(t('Enter an amount in euros, such as 250 or 250,50. Leave it empty to clear it.', 'Escribe un importe en euros, como 250 o 250,50. Déjalo vacío para borrarlo.'), 'error')
    return
  }

  saving.value = channel
  try {
    emit('saveSpend', channel, amountCents)
  } finally {
    saving.value = null
  }
}

// Money arrives already formatted from the API, which is also where the
// decision lives about whether there is a figure at all -- the euro
// formatting that used to live here moved to server/utils/leads.ts, so the
// board, the drawer and this table cannot drift apart on it.
//
// An em dash, not €0: a referral has no ad spend, and a zero would put it in
// the same column of comparison as a channel that spent nothing this month
// but could.
function money(value: string | null) {
  return value ?? '—'
}
function percent(value: number | null) {
  return value === null ? '—' : `${value}%`
}
</script>

<template>
  <!-- On white, hairlines between rows, no zebra (canvas MxDXfys64T6RGM8rmFAVMe).
  Spend stays editable in place: it is the one column the clinic owns. -->
  <section class="flex flex-col">
    <div class="mb-2 flex items-baseline justify-between gap-3">
      <h2 class="text-[13px] font-semibold text-ink-900">{{ t('By channel', 'Por canal') }}</h2>
      <NuxtLink to="/reports" class="shrink-0 text-[12.5px] text-ink-muted underline decoration-line-control underline-offset-[3px] hover:text-ink-900">
        {{ t('Full report', 'Informe completo') }}
      </NuxtLink>
    </div>

    <div class="overflow-x-auto">
      <table class="w-full min-w-[520px] border-collapse text-[13px] [&_td+td]:tabular-nums">
        <thead>
          <tr class="border-b border-line text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">
            <th class="pb-2 pr-2.5 text-left font-medium">{{ t('Channel', 'Canal') }}</th>
            <th class="px-2.5 pb-2 text-right font-medium">{{ t('Spend', 'Gasto') }}</th>
            <th v-if="showAdConversions" class="px-2.5 pb-2 text-right font-medium" data-test="ad-conversions-heading" :title="t('As Google and Meta count them (for Meta, leads). Your own bookings are under Booked.', 'Las que cuentan Google y Meta (en Meta, los leads). Tus reservas reales están en Reservas.')">{{ t('Ad conversions', 'Conv. anuncios') }}</th>
            <th class="px-2.5 pb-2 text-right font-medium">{{ t('Leads', 'Leads') }}</th>
            <th class="px-2.5 pb-2 text-right font-medium">{{ t('Booked', 'Reservas') }}</th>
            <th class="px-2.5 pb-2 text-right font-medium">{{ t('Show rate', 'Asistencia') }}</th>
            <th class="pb-2 pl-2.5 text-right font-medium" :title="t('Cost per new patient', 'Coste por paciente nuevo')">{{ t('Cost per patient', 'Coste por paciente') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.channel" class="border-b border-line-row text-ink-700">
            <td class="py-2.5 pr-2.5 text-ink-900">{{ row.label }}</td>
            <td class="px-2.5 py-2 text-right">
              <UiInput
                v-if="editing === row.channel"
                v-model="draft"
                type="text"
                inputmode="decimal"
                size="sm" class="-my-1 w-20 text-right"
                :data-test="`spend-input-${row.channel}`"
                autofocus
                @keyup.enter="commit(row.channel)"
                @keyup.esc="editing = null"
                @blur="commit(row.channel)"
              />
              <button
                v-else
                type="button"
                class="rounded-ctl px-1.5 py-0.5 hover:bg-surface-subtle"
                :class="row.spend === null ? 'text-ink-faint' : ''"
                :disabled="saving === row.channel"
                :data-test="`spend-cell-${row.channel}`"
                :title="t('Record what you spent on this channel this month', 'Registra lo que has gastado en este canal este mes')"
                :aria-label="t(`Spend on ${row.label} this month`, `Gasto en ${row.label} este mes`)"
                @click="startEditing(row)"
              >{{ money(row.spend) }}</button>
            </td>
            <td v-if="showAdConversions" class="px-2.5 py-2.5 text-right" :class="row.adConversions === null ? 'text-ink-faint' : ''" :data-test="`ad-conversions-${row.channel}`">{{ money(row.adConversions) }}</td>
            <td class="px-2.5 py-2.5 text-right">{{ row.leads }}</td>
            <td class="px-2.5 py-2.5 text-right">{{ row.booked }}</td>
            <td class="px-2.5 py-2.5 text-right" :class="row.showRate === null ? 'text-ink-faint' : ''">{{ percent(row.showRate) }}</td>
            <td class="py-2.5 pl-2.5 text-right" :class="row.costPerNewPatient === null ? 'text-ink-faint' : 'text-ink-900'">{{ money(row.costPerNewPatient) }}</td>
          </tr>
          <tr class="font-medium text-ink-900">
            <td class="py-2.5 pr-2.5">{{ totals.label }}</td>
            <td class="px-2.5 py-2.5 text-right">{{ money(totals.spend) }}</td>
            <td v-if="showAdConversions" class="px-2.5 py-2.5 text-right">{{ money(totals.adConversions) }}</td>
            <td class="px-2.5 py-2.5 text-right">{{ totals.leads }}</td>
            <td class="px-2.5 py-2.5 text-right">{{ totals.booked }}</td>
            <td class="px-2.5 py-2.5 text-right">{{ percent(totals.showRate) }}</td>
            <td class="py-2.5 pl-2.5 text-right">{{ money(totals.costPerNewPatient) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
