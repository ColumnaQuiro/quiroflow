<script setup lang="ts">
import { lineConcept, partsLabel, type CollabLine } from '../../utils/collabMonth'
import type { CollabMonthData } from '../../composables/useCollabMonth'

// «Cobros»: every visit and payment of the month, what each leaves the
// practitioner and the clinic, and its proof.
const props = defineProps<{ data: CollabMonthData }>()
const { t, labelFor, plain, euros, firstName, personName, locale } = useCollabText()
const route = useRoute()
const { showToast } = useToast()
const { open } = usePaymentReceipts()

const who = ref<string | null>(typeof route.query.person === 'string' ? route.query.person : null)
const onlyMissing = ref(route.query.missing === '1')
const people = computed(() => props.data.people.filter((p) => p.id))
watch(people, (list) => { if (who.value && !list.some((p) => p.id === who.value)) who.value = null }, { immediate: true })
const ofWho = computed(() => props.data.lines.filter((l) => !who.value || l.practitionerId === who.value))
const missingCount = computed(() => ofWho.value.reduce((s, l) => s + l.missing.length, 0))
const lines = computed(() => (onlyMissing.value ? ofWho.value.filter((l) => l.missing.length) : ofWho.value))
const sum = (of: (l: CollabLine) => number) => lines.value.reduce((s, l) => s + of(l), 0)
const total = computed(() => ({ collected: sum((l) => l.collectedCents), activity: sum((l) => l.activityCents), commission: sum((l) => l.commissionCents), clinic: sum((l) => l.clinicCents) }))
// The figures above are the person's whole month, whatever the list shows.
const picked = computed(() => (who.value ? props.data.people.filter((p) => p.id === who.value) : props.data.people))
const add = (of: (p: (typeof picked.value)[number]) => number) => picked.value.reduce((s, p) => s + of(p), 0)
const other = computed(() => add((p) => p.otherPay.reduce((s, l) => s + l.cents, 0)))
const day = (iso: string) => new Date(iso).toLocaleDateString(locale.value, { day: 'numeric', month: 'short' })
const patient = (l: CollabLine) => props.data.patients[l.patientId ?? ''] ?? t('No patient', 'Sin paciente')
const category = (l: CollabLine) => (l.own ? t('Own', 'Propio') : t('Clinic', 'Centro'))
const methods = (l: CollabLine) => [...new Set(l.methods)].map(labelFor).join(' + ')
function done(l: CollabLine) {
  l.receipts.push(...l.missing.map((m) => m.paymentId))
  l.missing = []
}
async function see(l: CollabLine) {
  if (!(await open(l.receipts[0]!))) showToast(t('Could not open the receipt.', 'No se ha podido abrir el justificante.'), 'error')
}
function exportCsv() {
  const n = (c: number) => (c / 100).toFixed(2)
  downloadCsv(`${t('collections', 'cobros')}-${props.data.month}`, [
    [t('Date', 'Fecha'), t('Patient', 'Paciente'), t('Concept', 'Concepto'), t('Practitioner', 'Profesional'), t('Category', 'Categoría'), t('Payment', 'Pago'), t('Collected', 'Cobrado'), t('Activity', 'Actividad'), t('To the reserve', 'A la reserva'), t('Commission', 'Comisión'), t('Percentage', 'Porcentaje'), t('Clinic', 'Centro'), t('Receipt', 'Justificante')],
    ...lines.value.map((l) => [new Date(l.at).toLocaleDateString(locale.value), patient(l), lineConcept(l, t), personName(props.data, l.practitionerId), category(l), methods(l), n(l.collectedCents), n(l.activityCents), n(l.reserveCents), n(l.commissionCents), partsLabel(l.parts, t, euros), n(l.clinicCents), l.missing.length ? t('Missing', 'Falta') : l.receipts.length ? t('Yes', 'Sí') : '']),
  ])
}
defineExpose({ exportCsv })
const seg = (on: boolean) => ['h-8 rounded-ctlSm px-3 text-[13.5px] outline-none focus-visible:shadow-focus touch:h-11', on ? 'bg-ink-900 text-surface' : 'text-ink-700 hover:bg-surface-subtle']
const th = 'py-2.5 pr-3 text-[13px] font-normal text-ink-muted'
const td = 'whitespace-nowrap py-2.5 pr-3 align-top'
</script>

<template>
  <div>
    <CollabStats :items="[
      { label: t('Collected', 'Cobrado'), value: formatMoney(add((p) => p.collectedCents)), hint: t('Money that came in', 'Dinero que ha entrado'), cy: 'collections-collected' },
      { label: t('Activity', 'Actividad'), value: formatMoney(add((p) => p.activityCents)), hint: t('What counts for the commission', 'Lo que cuenta para la comisión') },
      { label: who ? t(`${firstName(personName(data, who))}’s commission`, `Comisión de ${firstName(personName(data, who))}`) : t('Commissions', 'Comisiones'), value: formatMoney(add((p) => p.commissionCents)), hint: other ? t(`${formatMoney(other)} of it for other concepts`, `${formatMoney(other)} por otros conceptos`) : undefined, cy: 'collections-commission' },
      { label: t('The clinic’s part', 'Parte del centro'), value: formatMoney(add((p) => p.clinicCents)) },
    ]" />
    <div class="mb-2 mt-5 flex flex-wrap items-center gap-3">
      <div class="inline-flex flex-wrap gap-1 rounded-ctl border border-line p-[3px]" role="group" :aria-label="t('Practitioner', 'Profesional')">
        <button type="button" :aria-pressed="!who" :class="seg(!who)" @click="who = null">{{ t('Everyone', 'Todos') }}</button>
        <button v-for="p in people" :key="p.id!" type="button" :aria-pressed="who === p.id" :class="seg(who === p.id)" data-cy="collections-person" @click="who = p.id">{{ firstName(personName(data, p.id)) }}</button>
      </div>
      <div class="inline-flex flex-wrap gap-1 rounded-ctl border border-line p-[3px]" role="group" :aria-label="t('Lines', 'Líneas')">
        <button type="button" :aria-pressed="!onlyMissing" :class="seg(!onlyMissing)" @click="onlyMissing = false">{{ t('All lines', 'Todas las líneas') }}</button>
        <button type="button" :aria-pressed="onlyMissing" :class="seg(onlyMissing)" data-cy="collections-missing" @click="onlyMissing = true">{{ t(`Without a receipt, ${missingCount}`, `Sin justificante, ${missingCount}`) }}</button>
      </div>
    </div>
    <p v-if="!lines.length" class="py-6 text-[14px] text-ink-muted">{{ t('Nothing to show.', 'No hay nada que mostrar.') }}</p>
    <div v-else class="overflow-x-auto">
      <table class="w-full min-w-[940px] text-[14px] tabular-nums" data-cy="collections-table">
        <thead><tr class="border-b border-line">
          <th scope="col" :class="[th, 'text-left']">{{ t('Date', 'Fecha') }}</th><th scope="col" :class="[th, 'text-left']">{{ t('Patient and concept', 'Paciente y concepto') }}</th><th scope="col" :class="[th, 'text-left']">{{ t('Category', 'Categoría') }}</th><th scope="col" :class="[th, 'text-left']">{{ t('Payment', 'Pago') }}</th>
          <th scope="col" :class="[th, 'text-right']">{{ t('Collected', 'Cobrado') }}</th><th scope="col" :class="[th, 'text-right']">{{ t('Activity', 'Actividad') }}</th><th scope="col" :class="[th, 'text-right']">{{ t('Commission', 'Comisión') }}</th><th scope="col" :class="[th, 'text-right']">{{ t('Clinic', 'Centro') }}</th><th scope="col" class="py-2.5 text-right text-[13px] font-normal text-ink-muted">{{ t('Receipt', 'Justificante') }}</th>
        </tr></thead>
        <tbody>
          <tr v-for="l in lines" :key="l.id" class="border-b border-line-divider text-ink-700" data-cy="collections-row">
            <td :class="td">{{ day(l.at) }}</td>
            <td class="py-2.5 pr-3 align-top"><NuxtLink v-if="l.patientId" :to="`/patients/${l.patientId}`" class="text-ink-900 hover:underline">{{ patient(l) }}</NuxtLink><span v-else class="text-ink-900">{{ patient(l) }}</span><span class="block text-[13px] text-ink-muted">{{ lineConcept(l, t) }}</span></td>
            <td :class="td">{{ category(l) }}</td>
            <td class="py-2.5 pr-3 align-top">{{ methods(l) }}</td>
            <td :class="[td, 'text-right']">{{ plain(l.collectedCents) }}</td>
            <td :class="[td, 'text-right']"><template v-if="l.activityCents || !l.reserveCents">{{ plain(l.activityCents) }}</template><span v-if="l.reserveCents" class="block" :class="l.activityCents ? 'text-[13px] text-ink-muted' : ''">{{ t(`${euros(l.reserveCents)} to the reserve`, `${euros(l.reserveCents)} a la reserva`) }}</span></td>
            <td class="py-2.5 pr-3 text-right align-top">{{ plain(l.commissionCents) }}<span v-if="l.parts.length" class="block text-[13px] text-ink-muted">{{ partsLabel(l.parts, t, euros) }}</span></td>
            <td :class="[td, 'text-right']">{{ plain(l.clinicCents) }}</td>
            <td class="py-2.5 text-right align-top">
              <CollabReceiptUpload v-if="l.missing.length" :payment-ids="l.missing.map((m) => m.paymentId)" :patient-id="l.patientId" @done="done(l)" />
              <UiBtn v-else-if="l.receipts.length" variant="link" data-cy="receipt-see" @click="see(l)">{{ t('See', 'Ver') }}</UiBtn>
            </td>
          </tr>
        </tbody>
        <tfoot><tr class="font-semibold text-ink-900">
          <th scope="row" colspan="4" class="py-3 text-left font-semibold">{{ t('Total', 'Total') }}</th><td :class="[td, 'text-right']">{{ plain(total.collected) }}</td><td :class="[td, 'text-right']">{{ plain(total.activity) }}</td><td :class="[td, 'text-right']">{{ plain(total.commission) }}</td><td :class="[td, 'text-right']">{{ plain(total.clinic) }}</td><td />
        </tr></tfoot>
      </table>
    </div>
  </div>
</template>
