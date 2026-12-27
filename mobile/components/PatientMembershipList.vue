<script setup lang="ts">
import type { PatientBilling, PatientMembershipRow } from '../../types/patientBilling'
import type { UiMenuItemDef } from '../../components/ui/Menu.vue'
import { formatMoney } from '../../utils/money'
import { scheduleIntervalLabel, scheduleStatusLabel } from '../../utils/paymentSchedules'

// The patient's memberships in Pagos, as the web's Billing tab has them:
// activate one, log a period paid or failed, pause or end it, and collect it
// by card or direct debit. The web writes a logged period and a cancellation
// on the click; here they ask first, because a thumb slips.
const props = defineProps<{ billing: PatientBilling; patientId: string }>()

const t = useT()
const { ask } = useAppConfirm()
const { preference: lang } = useLang()
const {
  can,
  canManagePackages,
  patientMemberships,
  membershipsLoading,
  paymentsFor,
  logPayment,
  setMembershipStatus,
  scheduleForMembership,
  scheduleProviders,
  chargesForSchedule,
  directDebitNextCharge,
  cancelAutopay,
  autopayFormFor,
  onAutopayStarted,
  onMembershipActivated,
  hasCard,
  usableMandate,
  mandateLabel,
  spendableCreditCents,
  creditLedgerCents,
  formatShortDateYear,
} = props.billing

const STATUS: Record<string, [string, string]> = { active: ['active', 'activa'], paused: ['paused', 'pausada'], cancelled: ['cancelled', 'cancelada'] }
const statusText = (s: string) => (STATUS[s] ? t(STATUS[s][0], STATUS[s][1]) : s)
const month = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(uiLocaleTag(lang.value), { month: 'short', year: 'numeric' })
const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(uiLocaleTag(lang.value), { day: 'numeric', month: 'short', year: 'numeric' })
const paymentsLine = (id: string) =>
  paymentsFor(id)
    .slice(0, 4)
    .map((p) => `${month(p.period_start)}: ${p.status === 'paid' ? t('paid', 'pagado') : t('failed', 'fallido')}`)
    .join(' · ')
function autopayLine(m: PatientMembershipRow): string {
  const s = scheduleForMembership(m.id)
  if (!s) return ''
  const next = directDebitNextCharge.value[s.id]
  return [
    `${scheduleProviders.value[s.id] === 'gocardless' ? t('Direct debit', 'Domiciliación') : t('Autopay', 'Pago automático')}: ${scheduleStatusLabel(s.status, t)}`,
    `${t('every', 'cada')} ${scheduleIntervalLabel(s.interval, s.interval_count, t)}`,
    `${chargesForSchedule(s.id)} ${t('charge(s)', 'cobro(s)')}`,
    next ? `${t('next charge', 'próximo cobro')} ${day(next)}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

async function askLog(m: PatientMembershipRow, status: 'paid' | 'failed') {
  const ok = await ask({
    title:
      status === 'paid'
        ? t(`Log ${formatMoney(m.price_cents)} as paid this month?`, `¿Registrar ${formatMoney(m.price_cents)} como pagado este mes?`)
        : t(`Log this month's ${formatMoney(m.price_cents)} as failed?`, `¿Registrar los ${formatMoney(m.price_cents)} de este mes como fallidos?`),
    body: `${m.membership_name}. ${t('It only notes it on the membership: nothing is charged.', 'Solo se anota en la membresía: no se cobra nada.')}`,
    confirmLabel: status === 'paid' ? t('Log payment', 'Registrar pago') : t('Log failed payment', 'Registrar pago fallido'),
    cancelLabel: t('Cancel', 'Cancelar'),
  })
  if (ok) await logPayment(m, status)
}
async function askCancel(m: PatientMembershipRow) {
  const s = scheduleForMembership(m.id)
  const ok = await ask({
    title: t(`Cancel ${m.membership_name}?`, `¿Cancelar ${m.membership_name}?`),
    body: [
      `${formatMoney(m.price_cents)} / ${t('period', 'periodo')}`,
      s?.status === 'active' ? t('Its automatic charge keeps running until you stop it, from the same menu.', 'Su cobro automático sigue activo hasta que lo detengas, en este mismo menú.') : '',
    ]
      .filter(Boolean)
      .join('\n'),
    confirmLabel: t('Cancel membership', 'Cancelar membresía'),
    cancelLabel: t('Keep it', 'Mantenerla'),
    danger: true,
  })
  if (ok) await setMembershipStatus(m, 'cancelled')
}

function menuOf(m: PatientMembershipRow): UiMenuItemDef[] {
  const s = scheduleForMembership(m.id)
  const log: UiMenuItemDef[] = canManagePackages.value
    ? [
        { label: t('Log payment', 'Registrar pago'), action: () => askLog(m, 'paid'), cy: 'membership-log-paid' },
        { label: t('Log failed payment', 'Registrar pago fallido'), action: () => askLog(m, 'failed'), cy: 'membership-log-failed' },
      ]
    : []
  const collect: UiMenuItemDef[] = can('billing_config')
    ? s?.status === 'active'
      ? [{ label: scheduleProviders.value[s.id] === 'gocardless' ? t('Stop the direct debit', 'Detener la domiciliación') : t('Stop autopay', 'Detener pago automático'), action: () => cancelAutopay(s.id), cy: 'membership-autopay-stop' }]
      : !s && (hasCard.value || usableMandate.value)
        ? [{ label: t('Set up autopay', 'Configurar pago automático'), action: () => (autopayFormFor.value = m.id), cy: 'membership-autopay-open' }]
        : []
    : []
  const status: UiMenuItemDef[] = canManagePackages.value
    ? [
        ...(m.status !== 'active' ? [{ label: t('Make active', 'Activar'), action: () => setMembershipStatus(m, 'active'), cy: 'membership-active' }] : []),
        ...(m.status === 'active' ? [{ label: t('Pause', 'Pausar'), action: () => setMembershipStatus(m, 'paused'), cy: 'membership-pause' }] : []),
        ...(m.status !== 'cancelled' ? [{ label: t('Cancel membership', 'Cancelar membresía'), action: () => askCancel(m), danger: true, cy: 'membership-cancel' }] : []),
      ]
    : []
  return [log, collect, status].filter((g) => g.length).flatMap((g, i) => g.map((item, j) => (i > 0 && j === 0 ? { ...item, divider: true } : item)))
}

const { membershipTemplates } = useBillingTemplates()
const activating = ref(false)
async function onActivated() {
  activating.value = false
  await onMembershipActivated()
}
const autopaying = computed(() => patientMemberships.value.find((m) => m.id === autopayFormFor.value) ?? null)
// A clinic that sells no memberships sees nothing about them.
const shown = computed(() => !membershipsLoading.value && (patientMemberships.value.length > 0 || (canManagePackages.value && membershipTemplates.value.length > 0)))
const plain = '[&>*]:!mt-0 [&>*]:!border-0 [&>*]:!bg-transparent [&>*]:!p-0'
</script>

<template>
  <section v-if="shown" class="rounded-card border border-line bg-surface px-3.5 pb-1.5 pt-3" data-cy="patient-membership-list">
    <h2 class="pb-1.5 text-[13px] font-normal text-ink-muted">{{ t('Memberships', 'Membresías') }}</h2>
    <ul>
      <li v-for="m in patientMemberships" :key="m.id" class="flex items-start gap-2 border-t border-line-divider py-2.5" data-cy="membership-row">
        <div class="min-w-0 flex-1">
          <p class="break-words text-[14px] leading-normal text-ink-900">{{ m.membership_name }}</p>
          <p class="text-[12.5px] leading-normal tabular-nums text-ink-muted">{{ statusText(m.status) }} · {{ formatMoney(m.price_cents) }}/{{ t('period', 'periodo') }} · {{ t('started', 'iniciada el') }} {{ formatShortDateYear(m.started_at) }}</p>
          <p v-if="paymentsLine(m.id)" class="text-[12.5px] leading-normal text-ink-muted">{{ paymentsLine(m.id) }}</p>
          <p v-if="autopayLine(m)" class="text-[12.5px] leading-normal tabular-nums text-ink-muted" data-cy="membership-autopay-status">{{ autopayLine(m) }}</p>
        </div>
        <UiMenu v-if="menuOf(m).length" class="-mr-2" :name="m.membership_name" :items="menuOf(m)" cy="membership-menu" />
      </li>
    </ul>
    <button v-if="canManagePackages && membershipTemplates.length" type="button" class="flex min-h-11 w-full items-center border-t border-line-divider text-left text-[14px] text-ink-700" data-cy="membership-activate-open" @click="activating = true">
      {{ t('Activate a membership', 'Activar una membresía') }}
    </button>

    <Teleport to="body">
      <AppSheet v-if="activating" :label="t('Activate a membership', 'Activar una membresía')" cy="membership-activate-sheet" @close="activating = false">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Activate a membership', 'Activar una membresía') }}</p>
        <PatientsActivateMembershipForm :patient-id="patientId" :spendable-credit-cents="spendableCreditCents" :credit-ledger-cents="creditLedgerCents" @activated="onActivated" />
        <AppButton variant="quiet" @click="activating = false">{{ t('Close', 'Cerrar') }}</AppButton>
      </AppSheet>
      <AppSheet v-if="autopaying" :label="t('Autopay', 'Pago automático')" cy="membership-autopay-sheet" @close="autopayFormFor = null">
        <p class="text-[17px] font-semibold text-ink-900">{{ t('Autopay', 'Pago automático') }}</p>
        <p class="-mt-2 text-[13px] text-ink-muted">{{ t(`${autopaying.membership_name}: ${formatMoney(autopaying.price_cents)} each time.`, `${autopaying.membership_name}: ${formatMoney(autopaying.price_cents)} cada vez.`) }}</p>
        <div :class="plain">
          <PatientsMembershipAutopayForm
            :patient-id="patientId"
            :membership="autopaying"
            :period="memberPeriod(autopaying)"
            :has-card="hasCard"
            :mandate-id="usableMandate?.gocardless_mandate_id ?? null"
            :mandate-label="mandateLabel"
            @started="onAutopayStarted"
            @cancel="autopayFormFor = null"
          />
        </div>
      </AppSheet>
    </Teleport>
  </section>
</template>
