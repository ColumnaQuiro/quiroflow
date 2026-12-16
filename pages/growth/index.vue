<script setup lang="ts">
import { SAMPLE_GROWTH_DASHBOARD } from '~/composables/useGrowthDashboard'
import { uiLocaleTag } from '~/utils/uiLanguage'

const t = useT()
const { can } = usePermission()
const store = useAccountStore()
const { hasGrowth, resolved } = useGrowthTier()
// Decided once the tier has resolved against a loaded account; before that a
// "no" may only mean the bootstrap has not landed yet.
const decided = computed(() => resolved.value && store.loaded)
const { data, loading, error, saveChannelSpend, reload, month, channel } = useGrowthDashboard(() => (decided.value ? hasGrowth.value : null))
const sample = useGrowthDashboardView(() => SAMPLE_GROWTH_DASHBOARD)
const { preference } = useLang()

// The period and the channel, as two dropdowns above the figures (canvas
// MxDXfys64T6RGM8rmFAVMe). They used to be two chips -- "Month to date",
// "All locations" -- styled as filters that did nothing. Every clinic of
// the account is counted, as before.
//
// "This month", "Last month", then the ten before by name. Counted from the
// browser's month, which is the clinic's but for an hour around midnight on
// the 1st; the endpoint treats any month not before its own as this one.
const MONTHS = computed(() => {
  const now = new Date()
  const out = [{ value: '', label: t('This month', 'Este mes') }]
  for (let back = 1; back <= 11; back++) {
    const d = new Date(now.getFullYear(), now.getMonth() - back, 15)
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const label = back === 1
      ? t('Last month', 'Mes pasado')
      : d.toLocaleDateString(uiLocaleTag(preference.value), { month: 'long', year: 'numeric' })
    out.push({ value, label: label.charAt(0).toUpperCase() + label.slice(1) })
  }
  return out
})
const CHANNELS = computed(() => [{ value: '', label: t('All channels', 'Todos los canales') }, ...(data.value?.channelOptions ?? [])])

// Reuses communication_config, the key that already gates Campaigns, rather
// than introducing a growth_access key. A new permission defaults to
// owner-only until someone visits Settings > Roles to grant it, which would
// hide the whole tier from every non-owner the day it ships -- the same trap
// the Waitlist nav item documents.
const allowed = computed(() => can('communication_config'))
</script>

<template>
  <UiPageHeader :title="t('Growth dashboard', 'Panel de crecimiento')" />

  <div class="flex-1 overflow-y-auto bg-surface">
    <div class="px-4 pb-10 pt-4 sm:px-6 lg:px-10 lg:pt-7">
      <GrowthPageNotice v-if="!allowed" kind="no-access" />

      <GrowthDashboardSkeleton v-else-if="!decided" />

      <template v-else-if="hasGrowth">
        <GrowthPageNotice v-if="error" kind="error" :title="error" data-test="dashboard-error" @retry="reload" />
        <template v-else>
          <div class="mb-[26px] flex min-h-[34px] flex-wrap items-center gap-0.5" data-test="growth-filters">
            <UiPlainSelect v-model="month" :label="t('Period', 'Periodo')" :options="MONTHS" data-test="growth-period" />
            <UiPlainSelect v-if="CHANNELS.length > 2 || channel" v-model="channel" :label="t('Channel', 'Canal')" :options="CHANNELS" data-test="growth-channel" />
          </div>
          <GrowthDashboardSkeleton v-if="loading || !data" />
          <GrowthDashboardBody v-else :data="data" @save-spend="saveChannelSpend" />
        </template>
      </template>

      <!-- Locked: the real dashboard body out of focus behind the upgrade
      card, rather than a separate mock that can drift from it -- fed sample
      figures, since without Growth the endpoint has none to give. inert keeps
      its links out of the tab order, so the only reachable controls are the
      card's own. -->
      <div v-else class="flex flex-col gap-4" data-test="growth-locked">
        <div class="relative isolate overflow-hidden rounded-card">
          <div inert aria-hidden="true" class="pointer-events-none absolute inset-0 -z-10 select-none overflow-hidden blur-[5px]">
            <GrowthDashboardBody v-if="sample" :data="sample" />
          </div>
          <div aria-hidden="true" class="absolute inset-0 -z-10 bg-surface-page/50" />
          <div class="flex justify-center px-2 py-8 sm:px-4">
            <GrowthUpgradePanel />
          </div>
        </div>
        <GrowthPlanComparison />
      </div>
    </div>
  </div>
</template>
