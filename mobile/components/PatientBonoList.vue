<script setup lang="ts">
import type { PackagePurchaseRow, PatientBilling } from '../../types/patientBilling'
import { formatMoney } from '../../utils/money'
import { bonoPaidLine } from '../../utils/moneyCorrections'
import { bonoUsable } from '../../utils/bonoExpiry'
import { scheduleStatusLabel } from '../../utils/paymentSchedules'

// The patient's bonos in Pagos: where each one stands in two lines, «Cobrar»
// when money is still to come in, and everything else behind its ⋯, which is
// the web's own menu (usePatientBilling bonoMenu, so the same rules decide what
// is offered). The panels that menu opens are the web's too, in a sheet.
const props = defineProps<{ billing: PatientBilling; patientId: string }>()

const t = useT()
const {
  can,
  canManagePackages,
  canTakePayments,
  purchases,
  bonoMenu,
  bonoToday,
  bonoDate,
  bonoExpired,
  bonoExpiryNote,
  bonoMoney,
  moneyWords,
  packageOwedCents,
  packageDueCents,
  packagePosition,
  packageInstallmentLine,
  unpaidVisits,
  openLogSession,
  collectOnPackageId,
  collectOnPackage,
  onBonoCollected,
  openLinkPaymentId,
  linkedPaymentsFor,
  candidatePaymentsFor,
  openSharesPackageId,
  shareCounts,
  scheduleForPackage,
  cancelAutopay,
  autopayFormFor,
  onAutopayStarted,
  hasCard,
  cardLabel,
  invoices,
  spendableCreditCents,
  creditLedgerCents,
  loadAll,
} = props.billing

function statusOf(p: PackagePurchaseRow): string {
  const left = p.sessions_total - p.sessions_used
  const parts: string[] = []
  if (bonoExpired(p)) {
    parts.push(t(`Expired on ${bonoDate(p.expires_at!)}`, `Caducado el ${bonoDate(p.expires_at!)}`))
    if (left > 0) parts.push(t(`${left} unused`, `${left} sin usar`))
  } else if (p.is_closed) parts.push(t('Closed', 'Cerrado'))
  else if (p.shared) parts.push(p.ownerName ? t(`Shared by ${p.ownerName}`, `Compartido por ${p.ownerName}`) : t('Shared', 'Compartido'))
  else if (packageOwedCents(p) > 0) {
    const due = packageDueCents(p)
    parts.push(due > 0 ? `${formatMoney(due)} ${t('owed', 'pendiente')}` : t('Up to date', 'Al corriente'))
    parts.push(`${formatMoney(p.price_cents - packageOwedCents(p))} ${t('paid of', 'pagado de')} ${formatMoney(p.price_cents)}`)
  } else parts.push(bonoPaidLine(p, bonoMoney(p), moneyWords))
  const plan = p.shared ? '' : packageInstallmentLine(p)
  if (plan) parts.push(plan)
  const expiry = bonoExpiryNote(p)
  if (expiry) parts.push(expiry.text)
  return parts.join(' · ')
}
const sessionsOf = (p: PackagePurchaseRow) => `${p.sessions_total - p.sessions_used} ${t('of', 'de')} ${p.sessions_total} ${t('sessions left', 'sesiones restantes')}`

// Autopay takes what is left of a bono from the patient's own card: the
// owner's bono only, and the server asks for billing_config.
const cardName = computed(() => cardLabel.value ?? t('the saved card', 'la tarjeta guardada'))
const canAutopay = computed(() => can('billing_config'))
function menuOf(p: PackagePurchaseRow) {
  const items = bonoMenu(p)
  const schedule = p.shared ? undefined : scheduleForPackage(p.id)
  if (!canAutopay.value || p.shared) return items
  if (schedule?.status === 'active') return [...items, { label: t('Stop autopay', 'Detener pago automático'), action: () => cancelAutopay(schedule.id), divider: true, cy: 'bono-autopay-stop' }]
  if (!schedule && hasCard.value && packageOwedCents(p) > 0) return [...items, { label: t('Set up autopay', 'Configurar pago automático'), action: () => (autopayFormFor.value = p.id), divider: true, cy: 'bono-autopay' }]
  return items
}

const byId = (id: string | null) => (id ? (purchases.value.find((p) => p.id === id) ?? null) : null)
const collecting = computed(() => byId(collectOnPackageId.value))
const linking = computed(() => byId(openLinkPaymentId.value))
const sharing = computed(() => byId(openSharesPackageId.value))
const autopaying = computed(() => byId(autopayFormFor.value))

const unpaidNote = computed(() => {
  const n = unpaidVisits.value.length
  return n === 1 ? t('1 visit has no session or payment.', '1 visita no tiene sesión ni pago.') : t(`${n} visits have no session or payment.`, `${n} visitas no tienen sesión ni pago.`)
})

// The newest few: a patient of years has dozens.
const FEW = 5
const all = ref(false)
// The web's panel sits in a box of its own on its card; in a sheet it does not.
const plain = '[&>*]:!mt-0 [&>*]:!border-0 [&>*]:!bg-transparent [&>*]:!p-0'
</script>

<template>
  <section v-if="purchases.length" class="rounded-card border border-line bg-surface px-3.5 pb-1.5 pt-3" data-cy="patient-bono-list">
    <h2 class="pb-1.5 text-[13px] font-normal text-ink-muted">{{ t('Bonos', 'Bonos') }}</h2>
    <ul>
      <li v-for="p in all ? purchases : purchases.slice(0, FEW)" :key="p.id" class="border-t border-line-divider py-2.5" data-cy="bono-row">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <p class="break-words text-[14px] leading-normal text-ink-900">{{ p.package_name }}</p>
            <p v-if="!bonoExpired(p)" class="text-[12.5px] leading-normal tabular-nums text-ink-muted">{{ sessionsOf(p) }}</p>
            <p class="text-[12.5px] leading-normal tabular-nums text-ink-muted" data-cy="bono-status">{{ statusOf(p) }}</p>
            <p v-if="p.gift_reason" class="text-[12.5px] leading-normal text-ink-muted">{{ p.gift_reason }}</p>
            <p v-if="!p.shared && scheduleForPackage(p.id)" class="text-[12.5px] leading-normal tabular-nums text-ink-muted" data-cy="bono-autopay-status">
              {{ t('Autopay', 'Pago automático') }}: {{ scheduleStatusLabel(scheduleForPackage(p.id)!.status, t) }}, {{ scheduleForPackage(p.id)!.installments_paid }}/{{ scheduleForPackage(p.id)!.installments_total }}
            </p>
          </div>
          <UiMenu v-if="menuOf(p).length" class="-mr-2" :name="p.package_name" :items="menuOf(p)" cy="bono-menu" />
        </div>
        <button v-if="canManagePackages && unpaidVisits.length && bonoUsable(p, bonoToday)" type="button" class="mt-1 flex min-h-11 w-full items-center justify-between gap-3 text-left text-[13px] text-ink-700" data-cy="bono-unlogged-visits" @click="openLogSession(p)">
          <span class="min-w-0">{{ unpaidNote }}</span>
          <span class="shrink-0 underline underline-offset-[3px]">{{ t('Log it', 'Registrarla') }}</span>
        </button>
        <AppButton v-if="!p.shared && canTakePayments && packageOwedCents(p) > 0" class="mt-2 w-full" data-cy="bono-collect" @click="collectOnPackage(p)">{{ t('Take payment', 'Cobrar') }}</AppButton>
      </li>
    </ul>
    <button v-if="!all && purchases.length > FEW" type="button" class="flex h-11 w-full items-center border-t border-line-divider text-[13px] font-normal text-ink-700" data-cy="bonos-show-all" @click="all = true">{{ t(`Show all (${purchases.length})`, `Ver todos (${purchases.length})`) }}</button>

    <Teleport to="body">
      <AppSheet v-if="collecting" :label="t('Take payment', 'Cobrar')" cy="bono-collect-sheet" @close="collectOnPackageId = null">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Take payment', 'Cobrar') }}</p>
        <p class="-mt-2 text-[13px] tabular-nums text-ink-muted">{{ collecting.package_name }} · {{ statusOf(collecting) }}</p>
        <div :class="plain">
          <PatientsBonoCollectPanel
            :patient-id="patientId"
            :purchase="collecting"
            :owed-cents="packageOwedCents(collecting)"
            :position="packagePosition(collecting)"
            :spendable-credit-cents="spendableCreditCents"
            :credit-ledger-cents="creditLedgerCents"
            @recorded="onBonoCollected"
          />
        </div>
        <AppButton variant="quiet" @click="collectOnPackageId = null">{{ t('Close', 'Cerrar') }}</AppButton>
      </AppSheet>
      <AppSheet v-if="linking" :label="t('Link payment', 'Vincular pago')" cy="bono-link-sheet" @close="openLinkPaymentId = null">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Link payment', 'Vincular pago') }}</p>
        <p class="-mt-2 text-[13px] text-ink-muted">{{ linking.package_name }} · {{ statusOf(linking) }}</p>
        <div :class="plain">
          <PatientsBonoLinkPaymentPanel :patient-id="patientId" :purchase="linking" :linked="linkedPaymentsFor(linking)" :candidates="candidatePaymentsFor(linking)" :invoices="invoices" :credit-ledger-cents="creditLedgerCents" @changed="loadAll" />
        </div>
        <AppButton variant="quiet" @click="openLinkPaymentId = null">{{ t('Close', 'Cerrar') }}</AppButton>
      </AppSheet>
      <AppSheet v-if="sharing" :label="t('Share', 'Compartir')" cy="bono-share-sheet" @close="openSharesPackageId = null">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Share the bono', 'Compartir el bono') }}</p>
        <p class="-mt-2 text-[13px] text-ink-muted">{{ sharing.package_name }}. {{ t('Whoever you add can use its sessions.', 'Quien añadas podrá usar sus sesiones.') }}</p>
        <!-- Its results drop down over what is below: room for them. -->
        <div class="min-h-[260px]" :class="plain">
          <PatientsBonoSharesPanel :package-id="sharing.id" :patient-id="patientId" @count="shareCounts[sharing.id] = $event" />
        </div>
        <AppButton variant="quiet" @click="openSharesPackageId = null">{{ t('Close', 'Cerrar') }}</AppButton>
      </AppSheet>
      <AppSheet v-if="autopaying" :label="t('Autopay', 'Pago automático')" cy="bono-autopay-sheet" @close="autopayFormFor = null">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Autopay', 'Pago automático') }}</p>
        <p class="-mt-2 text-[13px] text-ink-muted">
          {{ autopaying.package_name }}.
          {{ t(`${formatMoney(packageOwedCents(autopaying))} still owed, charged to ${cardName}.`, `Quedan ${formatMoney(packageOwedCents(autopaying))}, que se cobran a ${cardName}.`) }}
          {{ t('In order: installments, every how many, days to years, and installments already paid.', 'En orden: plazos, cada cuántos, de días a años, y plazos ya pagados.') }}
        </p>
        <div :class="plain">
          <PatientsBonoAutopayForm :patient-id="patientId" :purchase="autopaying" :owed-cents="packageOwedCents(autopaying)" @started="onAutopayStarted" @cancel="autopayFormFor = null" />
        </div>
      </AppSheet>
    </Teleport>
  </section>
</template>
