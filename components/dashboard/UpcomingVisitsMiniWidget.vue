<script setup lang="ts">
const props = defineProps<{ dateRange?: unknown; practitionerId?: string; clinicId?: string }>()

const t = useT()
const supabase = useSupabaseClient()
const loading = ref(true)
const totalCount = ref(0)
const changePct = ref<number | null>(null)
const dailyAvg = ref(0)
const latest = useLatestRun()

function monthStart(offset: number) {
  const d = new Date()
  d.setDate(1)
  d.setHours(0, 0, 0, 0)
  d.setMonth(d.getMonth() + offset)
  return d
}
function daysInMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
}

async function load() {
  const isStale = latest.start()
  loading.value = true
  const rangeStart = monthStart(0)
  const rangeEnd = addMonths(rangeStart, 1)
  const prevStart = addMonths(rangeStart, -1)

  // The report's own rule (pages/reports/upcoming-visits.vue): cancelled,
  // missed and eliminated visits do not count.
  let currentQuery = supabase.from('appointments').select('*', { count: 'exact', head: true }).is('deleted_at', null).not('status', 'in', '(cancelled,no_show)').gte('starts_at', rangeStart.toISOString()).lt('starts_at', rangeEnd.toISOString())
  let prevQuery = supabase.from('appointments').select('*', { count: 'exact', head: true }).is('deleted_at', null).not('status', 'in', '(cancelled,no_show)').gte('starts_at', prevStart.toISOString()).lt('starts_at', rangeStart.toISOString())
  // Declared and then ignored until the dashboard's "own" scope needed it:
  // a practitioner's dashboard counted the whole clinic's month here.
  if (props.practitionerId) {
    currentQuery = currentQuery.eq('practitioner_id', props.practitionerId)
    prevQuery = prevQuery.eq('practitioner_id', props.practitionerId)
  }
  const [{ count: current, error }, { count: prevCount, error: prevError }] = await Promise.all([currentQuery, prevQuery])
  if (isStale()) return
  if (error || prevError) throw error ?? prevError

  totalCount.value = current ?? 0
  changePct.value = !prevCount ? null : Math.round(((totalCount.value - prevCount) / prevCount) * 100)
  dailyAvg.value = totalCount.value / daysInMonth(rangeStart)
  loading.value = false
}
onMounted(load)
// Mount-only, it went on showing the first practitioner's month after the
// filter above the dashboard moved to another.
watch(() => props.practitionerId, load)
</script>

<template>
  <div v-if="loading" class="space-y-2">
    <div v-for="i in 3" :key="i" class="flex items-center justify-between py-1.5">
      <UiSkeleton class="h-3 w-28 rounded-ctlSm" />
      <UiSkeleton class="h-3 w-8 rounded-ctlSm" />
    </div>
  </div>
  <ul v-else class="divide-y divide-line-row2 text-[13px]">
    <li class="flex items-center justify-between py-1.5">
      <span class="text-ink-700">{{ t('This month', 'Este mes') }}</span>
      <span class="tabular-nums text-[12.5px] text-ink-900">{{ totalCount }}</span>
    </li>
    <li class="flex items-center justify-between py-1.5">
      <span class="text-ink-700">{{ t('vs. last month', 'frente al mes pasado') }}</span>
      <span class="tabular-nums text-[12.5px]" :class="changePct !== null && changePct < 0 ? 'text-danger-text' : 'text-success-text'">
        {{ changePct === null ? '—' : `${changePct > 0 ? '+' : ''}${changePct}%` }}
      </span>
    </li>
    <li class="flex items-center justify-between py-1.5">
      <span class="text-ink-700">{{ t('Daily average', 'Media diaria') }}</span>
      <span class="tabular-nums text-[12.5px] text-ink-900">{{ dailyAvg.toFixed(1) }}</span>
    </li>
  </ul>
</template>
