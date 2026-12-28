<script setup lang="ts">
import { bucketLabel, invoicesTheClinic, type CollabPerson } from '../../utils/collabMonth'
import { PAY_LINE_LABELS } from '../../composables/usePayMonth'

// «Comisiones» for a clinic with collaborators: what each is owed, how it
// comes out, and closing the month. The other clinics keep the report as it was.
const { t, monthName, monthTitle, plain, pct, euros, firstName, personName } = useCollabText()
const month = useMonthParam('last')
const { data, loading, failed, load } = useCollabMonth(month)
const exportsBlocked = useExportsBlocked()
const { showToast } = useToast()
const call = useCollabApi()
const { practitioners, ensureLoaded } = useTeamDirectory()
onMounted(() => ensureLoaded().catch(() => {}))

const people = computed(() => (data.value?.people ?? []).filter((p) => p.id && p.hasPlan))
const sum = (of: (p: CollabPerson) => number) => people.value.reduce((s, p) => s + of(p), 0)
const picked = ref<string | null>(null)
const person = computed(() => people.value.find((p) => p.id === picked.value) ?? people.value[0] ?? null)
const name = (p: CollabPerson) => personName(data.value!, p.id)
const breakdown = computed(() => {
  const p = person.value
  if (!p) return []
  return [
    ...p.buckets.map((b, i) => ({ key: `b${i}`, cells: [bucketLabel(b, !!data.value!.separateOwn[p.id!], t, euros), plain(b.activityCents), pct(b.pct), plain(b.commissionCents)] })),
    ...p.otherPay.map((l) => ({ key: l.key, cells: [t(PAY_LINE_LABELS[l.key]![0], PAY_LINE_LABELS[l.key]![1]), '', l.detail, plain(l.cents)] })),
  ]
})
const missingOf = computed(() => people.value.map((p) => ({ p, n: data.value!.lines.filter((l) => l.practitionerId === p.id).reduce((s, l) => s + l.missing.length, 0) })).filter((x) => x.n))

// Somebody with no plan yet: chosen here, or in their file under Personal.
const withoutPlan = computed(() => practitioners.value.filter((m) => !data.value?.plans[m.id]))
const editing = ref<string | null>(null)
const editingName = computed(() => practitioners.value.find((m) => m.id === editing.value)?.full_name ?? data.value?.members[editing.value ?? ''] ?? '')
function pickNew(e: Event) {
  const el = e.target as HTMLSelectElement
  if (el.value) editing.value = el.value
  el.value = ''
}

const closing = ref(false)
const reopening = ref(false)
const drafting = ref(false)
const busy = ref(false)
const started = computed(() => month.value <= new Date().toISOString().slice(0, 7))
async function reopen() {
  busy.value = true
  try {
    await call('reopen', { method: 'POST', body: { month: month.value } })
    reopening.value = false
    await load()
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode
    showToast(status === 409 ? t('The month after it is closed. Reopen that one first.', 'El mes siguiente está cerrado. Reabre antes ese.') : t('Could not reopen the month. Try again.', 'No se ha podido reabrir el mes. Inténtalo de nuevo.'), 'error')
  }
  busy.value = false
}
function exportCsv() {
  const n = (c: number) => (c / 100).toFixed(2)
  downloadCsv(`${t('commissions', 'comisiones')}-${month.value}`, [
    [t('Person', 'Persona'), t('Visits', 'Visitas'), t('Activity', 'Actividad'), t('Commission', 'Comisión'), t('Clinic', 'Centro'), t('Withheld', 'Retención'), t('To pay', 'A pagar')],
    ...people.value.map((p) => [name(p), String(p.visits), n(p.activityCents), n(p.commissionCents), n(p.clinicCents), n(p.irpfCents), n(p.payableCents)]),
  ])
}
</script>

<template>
  <CollabFrame v-model:month="month" :title="t('Commissions', 'Comisiones')" :loading="loading" :failed="failed" cy="commissions" @retry="load">
    <template #actions>
      <UiBtn :disabled="loading || failed || exportsBlocked" data-cy="commissions-csv" @click="exportCsv">{{ t('Export', 'Exportar') }}</UiBtn>
      <ExportTrialTip />
      <template v-if="data">
        <template v-if="data.closedAt">
          <span class="text-[13px] text-ink-muted" data-cy="month-closed">{{ t('Closed', 'Cerrado') }}</span>
          <UiBtn variant="link" data-cy="month-reopen" @click="reopening = true">{{ t('Reopen', 'Reabrir') }}</UiBtn>
        </template>
        <UiBtn v-else-if="started" variant="primary" data-cy="month-close" @click="closing = true">{{ t(`Close ${monthName(month)}`, `Cerrar ${monthName(month)}`) }}</UiBtn>
      </template>
    </template>
    <template v-if="data">
      <CollabStats :items="[
        { label: t('Commissions', 'Comisiones'), value: formatMoney(sum((p) => p.commissionCents)), cy: 'commissions-total' },
        { label: t('Income tax withheld', 'Retenciones de IRPF'), value: formatMoney(sum((p) => p.irpfCents)), hint: t('For the tax office', 'Para Hacienda') },
        { label: t('To pay', 'A pagar'), value: formatMoney(sum((p) => p.payableCents)), hint: people.length === 1 ? t('To one collaborator', 'A un colaborador') : t(`To ${people.length} collaborators`, `A ${people.length} colaboradores`), cy: 'commissions-payable' },
        { label: t('The clinic keeps', 'Se queda el centro'), value: formatMoney(sum((p) => p.clinicCents)) },
      ]" />
      <p v-if="!people.length" class="mt-6 text-[14px] text-ink-muted">{{ t('Nobody has their pay set up yet.', 'Nadie tiene configurada su retribución todavía.') }}</p>
      <CollabTable
        v-else
        class="mt-3"
        :label="t('Commissions', 'Comisiones')"
        cy="commissions-people"
        selectable
        :head="[t('Person', 'Persona'), t('Visits', 'Visitas'), t('Activity', 'Actividad'), t('Commission', 'Comisión'), t('Clinic', 'Centro'), t('Withheld', 'Retención'), t('To pay', 'A pagar')]"
        :rows="people.map((p) => ({ key: p.id!, selected: people.length > 1 && p.id === person?.id, cells: [name(p), String(p.visits), plain(p.activityCents), plain(p.commissionCents), plain(p.clinicCents), plain(p.irpfCents), plain(p.payableCents)] }))"
        :total="[t('Total', 'Total'), String(sum((p) => p.visits)), plain(sum((p) => p.activityCents)), plain(sum((p) => p.commissionCents)), plain(sum((p) => p.clinicCents)), plain(sum((p) => p.irpfCents)), plain(sum((p) => p.payableCents))]"
        @select="(k) => (picked = k)"
      />
      <label v-if="withoutPlan.length && !data.closedAt" class="mt-2 inline-block">
        <span class="sr-only">{{ t('Set up somebody’s pay', 'Configurar la retribución de alguien') }}</span>
        <select class="cursor-pointer bg-transparent py-1 text-[13.5px] text-ink-700 underline decoration-line-control underline-offset-[3px] outline-none focus-visible:shadow-focus touch:min-h-[44px]" data-cy="commissions-add" @change="pickNew">
          <option value="">{{ t('+ Add somebody’s pay', '+ Añadir retribución') }}</option>
          <option v-for="m in withoutPlan" :key="m.id" :value="m.id">{{ m.full_name }}</option>
        </select>
      </label>

      <section v-if="person" data-cy="commissions-breakdown">
        <div class="mt-9 flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1">
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t(`How ${firstName(name(person))}’s comes out`, `Cómo sale lo de ${firstName(name(person))}`) }}</h2>
          <div class="flex flex-wrap gap-5">
            <UiBtn v-if="invoicesTheClinic(person)" variant="link" data-cy="commissions-draft" @click="drafting = true">{{ t('Invoice draft', 'Borrador de factura') }}</UiBtn>
            <UiBtn variant="link" :to="`/reports/collections?month=${month}&person=${person.id}`">{{ t('See the lines', 'Ver sus líneas') }}</UiBtn>
            <UiBtn v-if="!data.closedAt" variant="link" data-cy="commissions-edit" @click="editing = person.id">{{ t('Edit brackets', 'Editar tramos') }}</UiBtn>
          </div>
        </div>
        <CollabTable class="mt-1" :label="t('Brackets', 'Tramos')" cy="commissions-brackets" :head="[t('Bracket', 'Tramo'), t('Activity', 'Actividad'), t('Percentage', 'Porcentaje'), t('Commission', 'Comisión')]" :rows="breakdown" :total="[t('Total', 'Total'), plain(person.activityCents), '', plain(person.commissionCents)]" />
      </section>

      <section v-if="!data.closedAt && (data.pendingOwn || missingOf.length)" data-cy="before-closing">
        <h2 class="mt-9 text-[15px] font-semibold text-ink-900">{{ t('Before closing', 'Antes de cerrar') }}</h2>
        <CollabRow v-if="data.pendingOwn" :label="data.pendingOwn === 1 ? t('1 own patient to approve', '1 paciente propio por aprobar') : t(`${data.pendingOwn} own patients to approve`, `${data.pendingOwn} pacientes propios por aprobar`)" :hint="t('For now they count as the clinic’s patients', 'Por ahora, como paciente del centro')"><UiBtn variant="link" to="/patients/own">{{ t('Review', 'Revisar') }}</UiBtn></CollabRow>
        <CollabRow v-for="m in missingOf" :key="m.p.id!" :label="m.n === 1 ? t(`1 payment of ${firstName(name(m.p))} without a receipt`, `1 cobro de ${firstName(name(m.p))} sin justificante`) : t(`${m.n} payments of ${firstName(name(m.p))} without a receipt`, `${m.n} cobros de ${firstName(name(m.p))} sin justificante`)"><UiBtn variant="link" :to="`/reports/collections?month=${month}&person=${m.p.id}&missing=1`">{{ t('See', 'Ver') }}</UiBtn></CollabRow>
      </section>

      <ReportsPayPlanEditor v-if="editing" :team-member-id="editing" :name="editingName" :plan="data.plans[editing] ?? null" :month="month" @close="editing = null" @saved="editing = null; load()" />
      <CollabInvoiceDraft v-if="drafting && person" :person="person" :name="name(person)" :month="month" :separate-own="!!data.separateOwn[person.id!]" @close="drafting = false" />
      <CollabCloseMonth v-if="closing" :data="data" @close="closing = false" @closed="closing = false; load()" />
      <UiConfirmDialog v-if="reopening" :title="t(`Reopen ${monthTitle(month)}?`, `¿Reabrir ${monthName(month)}?`)" :confirm-label="t('Reopen', 'Reabrir')" :cancel-label="t('Cancel', 'Cancelar')" :busy="busy" @confirm="reopen" @cancel="reopening = false">
        <p class="text-[14px] leading-relaxed text-ink-500">{{ t('Its payments can be changed again, and its figures are worked out again.', 'Sus cobros se podrán volver a cambiar y sus cifras se calcularán de nuevo.') }}</p>
      </UiConfirmDialog>
    </template>
  </CollabFrame>
</template>
