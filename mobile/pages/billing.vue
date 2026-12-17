<script lang="ts">
// Across mounts of this screen within one app run.
let shownBefore = false
</script>

<script setup lang="ts">
import { formatMoney } from '../../utils/money'

// Bonos, balance and every invoice. No longer a tab: Plan shows the latest
// and opens this for the rest (mobile/composables/useAppNav.ts).
definePageMeta({ layout: 'patient' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

const t = useT()
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const { patient } = useIdentity()
// What the clinic shows in the app (Settings › App de pacientes › Visibilidad).
const { features } = usePatientAppExtras()
const patientId = computed(() => patient.value?.id ?? '')

const { loading: moneyLoading, outstandingCents, creditLedgerCents, activePackages, expiredPackages, activeMembership, refresh: refreshMoney } = usePatientFinancialSummary(
  () => patientId.value,
)
// The live bonos, then the expired ones with sessions they never used, greyed
// («Caducado el 3 dic 2026 · 4 sin usar»): the first thing someone whose bono
// vanished from this list would ask the desk about.
const shownPackages = computed(() => [...activePackages.value, ...expiredPackages.value])

// Fresh figures each time this screen is shown again and when the app comes
// back to the front -- see PatientHome.vue: the cached summary otherwise kept
// a debt paid at the desk on screen until the app was force-quit.
onMounted(() => {
  if (shownBefore) refreshMoney()
  shownBefore = true
})
function onVisible() {
  if (document.visibilityState === 'visible') refreshMoney()
}
onMounted(() => document.addEventListener('visibilitychange', onVisible))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible))
const { invoices, loading: invoicesLoading, loadError: invoicesError, reload: reloadInvoices, busyId, download } = usePatientInvoices(() => patientId.value)

// "Pagar", shared with the portal: re-read the invoices when the patient
// comes back from paying.
const { enabled: canPayOnline, payingId, error: payError, pay } = usePatientPay(() => reloadInvoices())

// What is unpaid, not the balance, as the staff record shows it
// (components/patient/BalanceCard.vue, utils/owing.ts): a family bono's
// beneficiary was shown a debt for visits already paid for from the bono.
const amountDueCents = computed(() => outstandingCents.value)

// The card visits are paid with from the app, where the clinic allows it.
const { enabled: appPayEnabled, card: payCard, cardOwner, addingCard, error: cardError, addCard } = useAppPayments(() => patientId.value)

const showAll = ref(false)
const PREVIEW = 8
const visibleInvoices = computed(() => (showAll.value ? invoices.value : invoices.value.slice(0, PREVIEW)))

function eur(cents: number) {
  return formatMoney(cents)
}
</script>

<template>
  <PatientScreen :title="t('Payments and invoices', 'Pagos y facturas')" back="/visits">
    <div class="grid grid-cols-2 gap-3">
      <div class="rounded-card border border-line bg-surface p-3.5 shadow-card">
        <p class="text-[11px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ t('Credit', 'Saldo') }}</p>
        <p v-if="moneyLoading" class="mt-2"><UiSkeleton class="h-6 w-16 rounded-ctlSm" /></p>
        <p v-else class="mt-1 text-[22px] font-semibold tracking-tightTitle text-ink-900">{{ eur(creditLedgerCents) }}</p>
      </div>
      <div class="rounded-card border border-line bg-surface p-3.5 shadow-card">
        <p class="text-[11px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ t('Outstanding', 'Pendiente') }}</p>
        <p v-if="moneyLoading" class="mt-2"><UiSkeleton class="h-6 w-16 rounded-ctlSm" /></p>
        <p v-else class="mt-1 text-[22px] font-semibold tracking-tightTitle" :class="amountDueCents > 0 ? 'text-danger-text' : 'text-ink-900'">
          {{ eur(amountDueCents) }}
        </p>
      </div>
    </div>

    <div v-if="features.bonos" class="mt-3">
      <PatientCard :title="t('Your packages', 'Tus bonos')">
        <div v-if="moneyLoading"><UiSkeleton class="h-10 w-full rounded-ctl" /></div>
        <div v-else-if="shownPackages.length > 0" class="space-y-4">
          <PatientBonoProgress
            v-for="pkg in shownPackages"
            :key="pkg.id"
            :name="pkg.package_name"
            :sessions-total="pkg.sessions_total"
            :sessions-used="pkg.sessions_used"
            :shared-by="pkg.shared ? pkg.ownerName : undefined"
            :wallet-id="pkg.shared || !features.wallet ? undefined : pkg.id"
            :expires-at="pkg.expires_at"
          />
          <p v-if="activeMembership" class="border-t border-line-divider pt-3 text-[12.5px] text-ink-muted">
            {{ t(`${activeMembership.membership_name} membership active`, `Membresía ${activeMembership.membership_name} activa`) }}
          </p>
        </div>
        <p v-else class="text-[13px] text-ink-faint">{{ t('You have no active package.', 'No tienes ningún bono activo.') }}</p>
      </PatientCard>
    </div>

    <div v-if="appPayEnabled" class="mt-3">
      <PatientCard :title="t('Your card', 'Tu tarjeta')">
        <PatientSavedCard :card="payCard" :busy="addingCard" :yours="cardOwner === 'payer'" @add="addCard" />
        <p v-if="cardError" role="alert" class="mt-2 text-[12.5px] text-danger-text">{{ cardError }}</p>
      </PatientCard>
    </div>

    <div class="mt-3">
      <PatientCard :title="t('Invoices', 'Facturas')" flush>
        <div v-if="invoicesLoading" class="space-y-3 p-4">
          <UiSkeleton class="h-8 w-full rounded-ctl" />
        </div>
        <ul v-else-if="invoices.length > 0" class="divide-y divide-line-divider">
          <li v-for="inv in visibleInvoices" :key="inv.id" class="flex items-center gap-2.5 px-4 py-3">
            <div class="min-w-0 flex-1">
              <p class="text-[13.5px] font-normal text-ink-900">{{ eur(inv.total_cents) }}</p>
              <p class="text-[12px] text-ink-faint">
                {{ new Date(inv.created_at).toLocaleDateString(locale) }}
                <template v-if="inv.invoice_number"> &middot; {{ inv.invoice_number }}</template>
              </p>
            </div>
            <span
              class="shrink-0 rounded-pill px-2 py-0.5 text-[11.5px] font-normal"
              :class="PATIENT_INVOICE_STATUS[inv.status]?.chip ?? 'bg-chip-bg text-chip-text'"
            >
              {{ t(PATIENT_INVOICE_STATUS[inv.status]?.label[0] ?? inv.status, PATIENT_INVOICE_STATUS[inv.status]?.label[1] ?? inv.status) }}
            </span>
            <button
              v-if="canPayOnline && inv.status === 'unpaid'"
              type="button"
              class="h-9 shrink-0 rounded-ctlSm bg-brand px-3 text-[12.5px] font-normal text-brand-on disabled:opacity-60"
              :disabled="payingId === inv.id"
              :data-cy="`patient-pay-${inv.id}`"
              @click="pay(inv.id)"
            >
              {{ payingId === inv.id ? t('Opening…', 'Abriendo…') : t('Pay', 'Pagar') }}
            </button>
            <button
              type="button"
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctlSm border border-line-control text-ink-600 disabled:opacity-50"
              :disabled="busyId === inv.id"
              :aria-label="t('Download PDF', 'Descargar PDF')"
              @click="download(inv)"
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">
                <path d="M8 2.5v7M5.4 7.2L8 9.8l2.6-2.6M3 12.5h10" />
              </svg>
            </button>
          </li>
        </ul>
        <PatientLoadError v-else-if="invoicesError" @retry="reloadInvoices" />
        <PatientEmpty v-else :text="t('No invoices yet.', 'Todavía no hay facturas.')" />
        <p v-if="payError" role="alert" class="border-t border-line-divider px-4 py-2.5 text-[12.5px] text-danger-text">{{ payError }}</p>
        <div v-if="!showAll && invoices.length > PREVIEW" class="border-t border-line-divider px-4 py-2.5">
          <button type="button" class="text-[12.5px] font-normal text-ink-muted" @click="showAll = true">
            {{ t(`Show all ${invoices.length}`, `Ver las ${invoices.length}`) }}
          </button>
        </div>
      </PatientCard>
    </div>
  </PatientScreen>
</template>
