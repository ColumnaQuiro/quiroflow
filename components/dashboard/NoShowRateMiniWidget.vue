<script setup lang="ts">
// KPI: no-show rate for the current week, with a point-delta against last
// week. Scoped to "this week" like WeeklyVisitsWidget/VisitSummaryWidget
// rather than the dashboard's period filter, since it's meant to answer
// "how are we doing right now."
const props = defineProps<{ practitionerId?: string; clinicId?: string }>()

interface ApptRow { status: string }

const t = useT()
const supabase = useSupabaseClient()
const thisWeekAppointments = useThisWeekAppointments()
const loading = ref(true)
const rate = ref<number | null>(null)
const deltaPts = ref<number | null>(null)
const latest = useLatestRun()

function rateFor(rows: ApptRow[]): number | null {
  const finished = rows.filter((r) => r.status === 'completed' || r.status === 'no_show')
  if (finished.length === 0) return null
  const noShow = finished.filter((r) => r.status === 'no_show').length
  return Math.round((noShow / finished.length) * 100)
}

async function fetchWeek(weekOf: Date): Promise<ApptRow[]> {
  const { from, to } = getWeekRange(weekOf)
  const { from: fromDate, to: toDate } = rangeBounds({ from, to })
  let query = supabase.from('appointments').select('status').gte('starts_at', fromDate.toISOString()).lte('starts_at', toDate.toISOString())
  if (props.practitionerId) query = query.eq('practitioner_id', props.practitionerId)
  if (props.clinicId) query = query.eq('clinic_id', props.clinicId)
  return fetchAllRows<ApptRow>((f, t) => query.range(f, t))
}

async function load() {
  const isStale = latest.start()
  loading.value = true
  const now = new Date()
  const lastWeek = new Date(now)
  lastWeek.setDate(lastWeek.getDate() - 7)
  // This week's rows are shared with the other this-week widgets; see
  // useThisWeekAppointments.
  const [thisWeekRows, lastWeekRows] = await Promise.all([thisWeekAppointments(props.practitionerId, props.clinicId), fetchWeek(lastWeek)])
  if (isStale()) return
  const thisRate = rateFor(thisWeekRows)
  const lastRate = rateFor(lastWeekRows)
  rate.value = thisRate
  deltaPts.value = thisRate !== null && lastRate !== null ? thisRate - lastRate : null
  loading.value = false
}
onMounted(load)
watch(() => [props.practitionerId, props.clinicId], load)
</script>

<template>
  <div v-if="loading" class="space-y-1.5">
    <UiSkeleton class="h-[23px] w-16 rounded-ctlSm" />
    <UiSkeleton class="h-3 w-40 rounded-ctlSm" />
  </div>
  <div v-else>
    <p class="tabular-nums text-[23px] font-semibold leading-none text-ink-900">{{ rate === null ? '—' : `${rate}%` }}</p>
    <p v-if="deltaPts !== null" class="mt-1.5 text-[12px] font-normal" :class="deltaPts > 0 ? 'text-danger-text' : 'text-success-text'">
      {{
        Math.abs(deltaPts) === 1
          ? t(`${deltaPts > 0 ? '+' : ''}${deltaPts} point vs last week`, `${deltaPts > 0 ? '+' : ''}${deltaPts} punto frente a la semana pasada`)
          : t(`${deltaPts > 0 ? '+' : ''}${deltaPts} points vs last week`, `${deltaPts > 0 ? '+' : ''}${deltaPts} puntos frente a la semana pasada`)
      }}
    </p>
    <!-- No delta has two causes, and the line used to blame last week for
         both: a Monday morning with nothing finished yet said "no finished
         visits last week" about a full one. -->
    <p v-else-if="rate === null" class="mt-1.5 text-[12px] text-ink-muted2">{{ t('No visits finished yet this week', 'Aún no ha terminado ninguna visita esta semana') }}</p>
    <p v-else class="mt-1.5 text-[12px] text-ink-muted2">{{ t('No finished visits last week to compare', 'Sin visitas terminadas la semana pasada para comparar') }}</p>
  </div>
</template>
