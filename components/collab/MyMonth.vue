<script setup lang="ts">
import type { CollabMonthData } from '../../composables/useCollabMonth'

// «Mi mes», the collaborator's own figures; web and app.
const props = defineProps<{ data: CollabMonthData }>()
const { t, labelFor, pct, minus } = useCollabText()
const store = useAccountStore()
const me = computed(() => props.data.people[0] ?? null)
const methods = computed(() => Object.entries(me.value?.byMethod ?? {}).filter(([, c]) => c).sort((a, b) => b[1] - a[1]))
const missing = computed(() => props.data.lines.flatMap((l) => l.missing))
const other = computed(() => me.value?.otherPay.reduce((s, l) => s + l.cents, 0) ?? 0)
const draft = ref(false)
</script>

<template>
  <p v-if="!me" class="text-[14px] text-ink-muted" data-cy="my-month-empty">{{ t('No visits or payments this month yet.', 'Todavía no hay visitas ni cobros este mes.') }}</p>
  <div v-else data-cy="my-month">
    <CollabStats :items="[
      { label: t('You will be paid', 'Vas a cobrar'), value: formatMoney(me.payableCents), hint: me.irpfCents ? t('With the tax already withheld', 'Con la retención ya quitada') : undefined, cy: 'my-month-payable' },
      { label: t('Activity', 'Actividad'), value: formatMoney(me.activityCents), hint: me.visits === 1 ? t('1 visit', '1 visita') : t(`${me.visits} visits`, `${me.visits} visitas`), cy: 'my-month-activity' },
      { label: t('Commission', 'Comisión'), value: formatMoney(me.commissionCents), cy: 'my-month-commission' },
      ...(me.irpfCents ? [{ label: t(`Tax withheld, ${pct(me.irpfPct)}`, `Retención, ${pct(me.irpfPct)}`), value: minus(me.irpfCents) }] : []),
    ]" />
    <div class="flex flex-wrap gap-x-14 gap-y-2">
      <section class="min-w-0 flex-1 basis-[300px]">
        <h2 class="mt-8 text-[15px] font-semibold text-ink-900">{{ t('Your visits', 'Tus visitas') }}</h2>
        <CollabRow v-if="me.firstVisits.count" :label="t(`First visits, ${me.firstVisits.count}`, `Primeras visitas, ${me.firstVisits.count}`)" :value="formatMoney(me.firstVisits.cents)" />
        <CollabRow v-if="me.otherVisits.count" :label="t(`Follow-ups, ${me.otherVisits.count}`, `Ajustes, ${me.otherVisits.count}`)" :value="formatMoney(me.otherVisits.cents)" />
        <CollabRow v-if="me.bonoVisits.count" :label="t(`Bono sessions, ${me.bonoVisits.count}`, `Sesiones de bono, ${me.bonoVisits.count}`)" :value="formatMoney(me.bonoVisits.cents)" />
        <CollabRow :label="t('Activity', 'Actividad')" :value="formatMoney(me.activityCents)" strong />
        <CollabRow v-if="other" :label="t('Other pay in your commission', 'Otros conceptos en tu comisión')" :value="formatMoney(other)" />
      </section>
      <section class="min-w-0 flex-1 basis-[300px]">
        <h2 class="mt-8 text-[15px] font-semibold text-ink-900">{{ t('What you collected', 'Lo que has cobrado') }}</h2>
        <CollabRow v-for="[m, c] in methods" :key="m" :label="labelFor(m)" :value="formatMoney(c)" />
        <CollabRow :label="t('Total', 'Total')" :value="formatMoney(me.collectedCents)" strong />
      </section>
    </div>
    <section v-if="missing.length || data.pendingOwn">
      <h2 class="mt-8 text-[15px] font-semibold text-ink-900">{{ t('Pending', 'Pendiente') }}</h2>
      <CollabRow v-if="missing.length" :label="missing.length === 1 ? t('1 payment without a receipt', '1 cobro sin justificante') : t(`${missing.length} payments without a receipt`, `${missing.length} cobros sin justificante`)">
        <UiBtn variant="link" :to="`/reports/receipts?month=${data.month}`" data-cy="my-month-receipts">{{ t('Upload', 'Subir') }}</UiBtn>
      </CollabRow>
      <CollabRow v-if="data.pendingOwn" :label="data.pendingOwn === 1 ? t('1 own patient waiting for approval', '1 paciente propio por aprobar') : t(`${data.pendingOwn} own patients waiting for approval`, `${data.pendingOwn} pacientes propios por aprobar`)" :hint="t('Until then they count as the clinic’s', 'Hasta entonces, como paciente del centro')">
        <CollabMyClaims />
      </CollabRow>
    </section>
    <UiBtn v-if="me.hasPlan && !me.employee && me.commissionCents" class="mt-8" data-cy="my-month-draft" @click="draft = true">{{ t('See the invoice draft', 'Ver borrador de factura') }}</UiBtn>
    <CollabInvoiceDraft v-if="draft" :person="me" :name="data.members[me.id ?? ''] ?? store.teamMember?.full_name ?? ''" :month="data.month" :separate-own="!!data.separateOwn[me.id ?? '']" @close="draft = false" />
  </div>
</template>
