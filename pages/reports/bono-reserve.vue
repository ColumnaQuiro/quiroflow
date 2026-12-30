<script setup lang="ts">
// «Reserva de bonos»: money taken for sessions still to be done. A bono not
// paid yet has sessions here and no money.
const { t, monthName, monthTitle, plain, signed, minus } = useCollabText()
const month = useMonthParam('this')
const { data, loading, failed, load } = useCollabMonth(month)
const r = computed(() => data.value?.reserve ?? null)
const lastDay = computed(() => {
  const [y, m] = month.value.split('-').map(Number)
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate()
})
const current = computed(() => month.value === new Date().toISOString().slice(0, 7))
const sold = computed(() => (r.value?.sold ?? []).map((s) => `${s.count} ${s.name}`).join(', '))
// What moved the balance and no bono of this month explains: an earlier,
// closed month changed underneath.
const unexplained = computed(() => (r.value ? r.value.offCents - r.value.off.reduce((s, o) => s + o.cents, 0) : 0))
const matches = computed(() => !!r.value && !r.value.off.length && Math.abs(unexplained.value) < 100)
const listed = ref(false)
const patients = computed(() => {
  const by = new Map<string, { id: string; name: string; bonos: string[]; sessions: number; cents: number }>()
  for (const p of r.value?.pending ?? []) {
    const e = by.get(p.patientId) ?? { id: p.patientId, name: data.value!.patients[p.patientId] ?? '', bonos: [], sessions: 0, cents: 0 }
    e.bonos.push(p.name)
    e.sessions += p.sessions
    e.cents += p.cents
    by.set(p.patientId, e)
  }
  return [...by.values()].sort((a, b) => b.cents - a.cents)
})
</script>

<template>
  <CollabFrame v-model:month="month" :title="t('Bono reserve', 'Reserva de bonos')" :loading="loading" :failed="failed" cy="report-reserve" @retry="load">
    <template v-if="r">
      <CollabStats :items="[
        { label: t('In the reserve', 'En la reserva'), value: formatMoney(r.endCents), hint: current ? t('As of today', 'A día de hoy') : t(`On ${lastDay} ${monthName(month)}`, `Al ${lastDay} de ${monthName(month)}`), cy: 'reserve-end' },
        { label: t(`Movement in ${monthName(month)}`, `Movimiento de ${monthName(month)}`), value: signed(r.endCents - r.startCents), hint: r.endCents >= r.startCents ? t('Move to the other account', 'Ingresar en la cuenta aparte') : t('Can come back from the other account', 'Puede volver de la cuenta aparte') },
        { label: t('Sessions to do', 'Sesiones pendientes'), value: String(r.endSessions) },
      ]" />
      <div class="flex flex-wrap gap-x-14 gap-y-2">
        <section class="min-w-0 flex-1 basis-[300px]">
          <h2 class="mb-1 mt-8 text-[15px] font-semibold text-ink-900">{{ monthTitle(month) }}</h2>
          <CollabRow :label="t('Opening balance', 'Saldo inicial')" :hint="t(`${r.startSessions} sessions were still to do`, `${r.startSessions} sesiones estaban por hacer`)" :value="formatMoney(r.startCents)" />
          <CollabRow :label="t('Paid for bonos', 'Cobrado por bonos')" :hint="sold ? t(`Sold: ${sold}`, `Vendidos: ${sold}`) : undefined" :value="signed(r.soldCents)" />
          <CollabRow :label="t('Sessions done', 'Sesiones hechas')" :hint="t(`${r.doneSessions} sessions, now activity`, `${r.doneSessions} sesiones, que pasan a actividad`)" :value="minus(r.doneCents)" />
          <CollabRow v-for="o in r.off" :key="o.name" :label="o.name" :hint="t('Closed, expired or edited', 'Cerrado, caducado o modificado')" :value="signed(o.cents)" />
          <CollabRow v-if="Math.abs(unexplained) >= 100" :label="t('Difference with the last closed month', 'Diferencia con el último mes cerrado')" :value="signed(unexplained)" />
          <CollabRow :label="t('Closing balance', 'Saldo final')" :value="formatMoney(r.endCents)" strong />
        </section>
        <section class="min-w-0 flex-1 basis-[440px]">
          <h2 class="mb-1 mt-8 text-[15px] font-semibold text-ink-900">{{ t('Sessions you owe', 'Sesiones que debes') }}</h2>
          <CollabTable
            :label="t('Sessions you owe', 'Sesiones que debes')"
            cy="reserve-bonos"
            :head="[t('Bono', 'Bono'), t('Patients', 'Pacientes'), t('Sessions', 'Sesiones'), t('Paid per session', 'Pagado por sesión'), t('Total', 'Total')]"
            :rows="r.bonos.map((b, i) => ({ key: String(i), cells: [`${b.name}, ${formatMoney(b.priceCents)}`, String(b.patients), String(b.sessions), plain(b.sessions ? Math.round(b.valueCents / b.sessions) : 0), plain(b.valueCents)] }))"
            :total="[t('Total', 'Total'), String(r.endPatients), String(r.endSessions), '', plain(r.endCents)]"
          />
          <p class="mt-3 text-[13px] text-ink-muted" data-cy="reserve-check">{{ matches ? t('The balance matches the sessions to do.', 'El saldo coincide con las sesiones pendientes.') : t('Payments and sessions alone do not explain the balance. The difference, and the bono it comes from, is listed beside.', 'Los cobros y las sesiones no explican todo el saldo. La diferencia, y el bono que la causa, está en la lista de al lado.') }}</p>
          <UiBtn v-if="patients.length" variant="link" class="mt-3" data-cy="reserve-patients" @click="listed = true">{{ patients.length === 1 ? t('See the patient', 'Ver el paciente') : t(`See the ${patients.length} patients`, `Ver los ${patients.length} pacientes`) }}</UiBtn>
        </section>
      </div>
      <UiModal v-if="listed" :title="t('Sessions you owe', 'Sesiones que debes')" size="md" cy="reserve-list" @close="listed = false">
        <ul>
          <li v-for="p in patients" :key="p.id" class="flex items-center justify-between gap-4 border-b border-line-divider py-3 text-[14px] last:border-b-0">
            <span class="min-w-0"><NuxtLink :to="`/patients/${p.id}`" class="text-ink-900 hover:underline">{{ p.name }}</NuxtLink><span class="block text-[13px] text-ink-muted">{{ p.bonos.join(', ') }} · {{ p.sessions === 1 ? t('1 session', '1 sesión') : t(`${p.sessions} sessions`, `${p.sessions} sesiones`) }}</span></span>
            <span class="shrink-0 tabular-nums">{{ formatMoney(p.cents) }}</span>
          </li>
        </ul>
      </UiModal>
    </template>
  </CollabFrame>
</template>
