<script setup lang="ts">
import { CLINIC_WIDE_REPORTS } from '~/utils/routePermissions'

// Where a report this role cannot open lands (middleware/account.global.ts),
// instead of the dashboard with nothing said: commissions and profitability
// are owners' only, and the clinic-wide reports (debtors, memberships,
// facturas…) cannot be narrowed to "Only their own figures". The reports list
// does not offer them; this is for a link or a bookmark.
const t = useT()
const route = useRoute()
const report = computed(() => (typeof route.query.report === 'string' ? route.query.report : ''))
const ownerOnly = computed(() => report.value === '/reports/commissions' || report.value === '/reports/profitability')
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
      <ReportsNoPermission :reason="reason" :owner-only="ownerOnly" />
    </div>
  </div>
</template>
