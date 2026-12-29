<script setup lang="ts">
import { CLINIC_WIDE_REPORTS, COLLAB_OWNER_REPORTS } from '~/utils/routePermissions'

// Where a report this role cannot open lands (middleware/account.global.ts),
// instead of the dashboard with nothing said: commissions and profitability
// are owners' only, and the clinic-wide reports (debtors, memberships,
// facturas…) cannot be narrowed to "Only their own figures". The reports list
// does not offer them; this is for a link or a bookmark.
const t = useT()
const route = useRoute()
const store = useAccountStore()
const report = computed(() => (typeof route.query.report === 'string' ? route.query.report : ''))
const ownerOnly = computed(() => report.value === '/reports/commissions' || report.value === '/reports/profitability')
// The accounts of «Cuentas y colaboradores», asked for with the module off: no
// permission is missing, so it does not say one is.
const moduleOff = computed(() => {
  const collab = COLLAB_OWNER_REPORTS.includes(report.value) || report.value === '/reports/my-month' || report.value === '/reports/receipts'
  return collab && !store.collaborators.enabled
})
// «Mi mes» and its receipts are each practitioner's own; the owner has the clinic's.
const practitionersOwn = computed(() => store.isOwner && !moduleOff.value && (report.value === '/reports/my-month' || report.value === '/reports/receipts'))
const reason = computed(() => {
  if (ownerOnly.value) return t('It shows what each person earns or costs.', 'Muestra lo que gana o cuesta cada persona.')
  if (CLINIC_WIDE_REPORTS.includes(report.value))
    return t(
      'Your role only shows your own figures (“Only their own figures”), and this report is about the whole clinic.',
      'Tu rol solo muestra tus propias cifras («Solo sus propios datos») y este informe es de toda la clínica.',
    )
  return null
})
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Reports', 'Informes')">
      <ReportsBackLink />
    </UiPageHeader>
    <div data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <UiEmptyState
        v-if="moduleOff"
        :title="t('This report is not switched on', 'Este informe no está activado')"
        :description="store.isOwner ? t('It belongs to Accounts and collaborators, which this clinic has off.', 'Forma parte de Cuentas y colaboradores, que esta clínica tiene desactivado.') : t('It belongs to Accounts and collaborators, which this clinic has off. The owner can turn it on.', 'Forma parte de Cuentas y colaboradores, que esta clínica tiene desactivado. Puede activarlo el propietario.')"
        data-cy="report-module-off"
      >
        <template v-if="store.isOwner" #actions>
          <UiBtn variant="primary" to="/settings/collaborators">{{ t('Go to Settings', 'Ir a Ajustes') }}</UiBtn>
        </template>
      </UiEmptyState>
      <UiEmptyState
        v-else-if="practitionersOwn"
        :title="t('Each practitioner has their own', 'Cada profesional tiene el suyo')"
        :description="t('This report shows a practitioner their own month. The clinic’s figures are in Accounts.', 'Este informe enseña a cada profesional su propio mes. Las cifras de la clínica están en Cuentas.')"
        data-cy="report-practitioners-own"
      />
      <ReportsNoPermission v-else :reason="reason" :owner-only="ownerOnly" />
    </div>
  </div>
</template>
