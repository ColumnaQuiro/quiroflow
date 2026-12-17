<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { readPhaseChange } from '../../utils/carePlanPhases'
import { isRouteAllowed } from '../../utils/routePermissions'

// "Para mirar": what needs somebody, one line each -- how many, what, and
// where it is dealt with. A line with nothing in it stays, grey, with a dash,
// so "nothing to recover" reads as an answer rather than a missing row. The
// two care-plan checks (a review booked as another type, a plan about to
// change frequency) only appear when there is something to do.
//
// Each count is the one its destination opens with: recalls at 3+ weeks
// (dashboard_recalls_due, as the sidebar and /recalls), care plans behind
// schedule (care_plan_continuity_alerts), the reviews and frequency changes
// exactly as the late-plans list reads them (care_plan_marked_visits,
// care_plan_phase_changes), unread conversations (inbox_unread_count, the
// Inbox badge) and unpaid bonos (useUnpaidBonos, the Debtors report). A count
// that cannot be read is left out, not shown as nothing.
//
// The counts depend on the database's clock (days since a visit, days
// behind a plan), so the report-figures specs skip this block:
// data-server-clock below.
const props = defineProps<{ practitionerId?: string; ownScope: boolean }>()

const RECALL_AFTER_DAYS = 21
const LATE_PLANS = '/recalls?tab=late-plans'

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { can } = usePermission()
const loadUnpaidBonos = useUnpaidBonos()
const latest = useLatestRun()

interface Line {
  key: string
  count: number
  text: string
  detail?: string
  emptyText?: string
  to: string
  where: string
  /** Shown only when there is something in it. */
  onlyWhenAny?: boolean
}

const loading = ref(true)
const counts = ref<Record<string, number | null>>({})
const owedCents = ref(0)

async function count<T>(key: string, run: () => PromiseLike<T>, read: (value: T) => number) {
  try {
    return [key, read(await run())] as const
  } catch (error) {
    console.error(`[dashboard] para mirar: ${key}`, error)
    return [key, null] as const
  }
}
function must<T extends { error: unknown }>(res: T): T {
  if (res.error) throw res.error
  return res
}

async function load() {
  const isStale = latest.start()
  loading.value = true
  const who = props.practitionerId || null
  const jobs: Promise<readonly [string, number | null]>[] = []
  if (can('recalls_access')) {
    jobs.push(
      count('recalls', async () => must(await supabase.rpc('dashboard_recalls_due' as never, { p_min_days: RECALL_AFTER_DAYS, p_practitioner_id: who } as never)), (r) => ((r.data as unknown as { count: number } | null)?.count ?? 0)),
      count(
        'latePlans',
        async () => {
          let query = supabase.from('care_plan_continuity_alerts').select('patient_id', { count: 'exact', head: true })
          if (who) query = query.eq('default_practitioner_id', who)
          return must(await query)
        },
        (r) => r.count ?? 0,
      ),
      count(
        'otherType',
        async () => {
          const today = new Date()
          today.setHours(0, 0, 0, 0)
          return must(await supabase.rpc('care_plan_marked_visits', { p_from: today.toISOString() }))
        },
        (r) => (r.data ?? []).filter((m) => m.mismatch && m.status === 'booked' && m.expected_appointment_type_id).length,
      ),
      count('frequency', async () => must(await supabase.rpc('care_plan_phase_changes')), (r) => (r.data ?? []).filter((x) => readPhaseChange(x.next_phase)).length),
    )
  }
  if (can('inbox_access')) {
    jobs.push(count('inbox', async () => must(await supabase.rpc('inbox_unread_count' as never)), (r) => (r.data as unknown as number | null) ?? 0))
  }
  // Money owed on bonos is the clinic's: it cannot be narrowed to one person,
  // so a dashboard limited to someone's own figures leaves it out.
  if (!props.ownScope) {
    jobs.push(
      count('bonos', loadUnpaidBonos, (debtors) => {
        owedCents.value = debtors.reduce((sum, d) => sum + d.owedCents, 0)
        return debtors.length
      }),
    )
  }
  const results = await Promise.all(jobs)
  if (isStale()) return
  counts.value = Object.fromEntries(results)
  loading.value = false
}
onMounted(load)
watch(() => props.practitionerId, load)

const lines = computed<Line[]>(() => {
  const c = counts.value
  const n = (key: string) => c[key] ?? 0
  const all: (Line | false)[] = [
    c.recalls != null && {
      key: 'recalls',
      count: n('recalls'),
      text: n('recalls') === 1 ? t('patient to recover', 'paciente para recuperar') : t('patients to recover', 'pacientes para recuperar'),
      detail: t('3 weeks or more without coming', '3 semanas o más sin venir'),
      emptyText: t('Nobody to recover', 'Nadie para recuperar'),
      to: '/recalls',
      where: t('Recalls', 'Recuperaciones'),
    },
    c.latePlans != null && {
      key: 'latePlans',
      count: n('latePlans'),
      text: n('latePlans') === 1 ? t('care plan behind schedule', 'plan de cuidados con retraso') : t('care plans behind schedule', 'planes de cuidados con retraso'),
      emptyText: t('No care plan behind schedule', 'Ningún plan de cuidados con retraso'),
      to: LATE_PLANS,
      where: t('Recalls', 'Recuperaciones'),
    },
    c.inbox != null && {
      key: 'inbox',
      count: n('inbox'),
      text: n('inbox') === 1 ? t('conversation to answer', 'conversación por responder') : t('conversations to answer', 'conversaciones por responder'),
      emptyText: t('Nothing to answer', 'Nada por responder'),
      to: '/inbox',
      where: t('Inbox', 'Bandeja'),
    },
    c.otherType != null && {
      key: 'otherType',
      count: n('otherType'),
      text: n('otherType') === 1 ? t('review booked as another type', 'revisión reservada con otro tipo') : t('reviews booked as another type', 'revisiones reservadas con otro tipo'),
      detail: t('not as their plan says', 'no como dice su plan'),
      to: LATE_PLANS,
      where: t('View', 'Ver'),
      onlyWhenAny: true,
    },
    c.frequency != null && {
      key: 'frequency',
      count: n('frequency'),
      text: n('frequency') === 1 ? t('patient about to change frequency', 'paciente a punto de cambiar de frecuencia') : t('patients about to change frequency', 'pacientes a punto de cambiar de frecuencia'),
      detail: t('book the next visits at the new one', 'reserva las siguientes con la nueva'),
      to: LATE_PLANS,
      where: t('View', 'Ver'),
      onlyWhenAny: true,
    },
    c.bonos != null && {
      key: 'bonos',
      count: n('bonos'),
      text: n('bonos') === 1 ? t('unpaid bono', 'bono sin pagar') : t('unpaid bonos', 'bonos sin pagar'),
      detail: n('bonos') > 0 ? t(`${formatMoney(owedCents.value)} in total`, `${formatMoney(owedCents.value)} en total`) : undefined,
      emptyText: t('No unpaid bonos', 'Ningún bono sin pagar'),
      to: '/reports/debtors',
      where: t('Debtors', 'Deudores'),
    },
  ]
  return all.filter((l): l is Line => !!l && (!l.onlyWhenAny || l.count > 0))
})

const reachable = (to: string) => isRouteAllowed(store, to.split('?')[0])
</script>

<template>
  <section class="flex flex-col" data-cy="panel-watch-list" data-server-clock="Para mirar" :aria-busy="loading ? 'true' : undefined">
    <h2 class="mb-1.5 text-[14px] font-semibold text-ink-900">{{ t('To look at', 'Para mirar') }}</h2>
    <template v-if="loading">
      <div v-for="i in 3" :key="i" class="flex items-center gap-3.5 border-b border-line-row py-3">
        <UiSkeleton class="h-3 w-5 rounded-ctlSm" />
        <UiSkeleton class="h-3 w-56 rounded-ctlSm" />
      </div>
    </template>
    <p v-else-if="lines.length === 0" class="py-3 text-[13px] text-ink-faint">{{ t('Nothing to look at.', 'Nada para mirar.') }}</p>
    <div v-else class="flex flex-col">
      <template v-for="line in lines" :key="line.key">
        <p v-if="line.count === 0" class="flex items-center gap-3.5 border-b border-line-row py-[11px] text-[13.5px] text-ink-faint last:border-b-0" :data-cy="`watch-${line.key}`">
          <span class="w-7 shrink-0">—</span>{{ line.emptyText }}
        </p>
        <NuxtLink
          v-else-if="reachable(line.to)"
          :to="line.to"
          class="group flex items-center gap-3.5 border-b border-line-row py-[11px] text-[13.5px] text-ink-900 last:border-b-0 hover:bg-surface-subtle"
          :data-cy="`watch-${line.key}`"
        >
          <span class="w-7 shrink-0 font-semibold tabular-nums">{{ line.count }}</span>
          <span class="min-w-0 flex-1">{{ line.text }}<span v-if="line.detail" class="text-ink-muted2"> · {{ line.detail }}</span></span>
          <span class="shrink-0 text-[12.5px] text-ink-muted2 group-hover:text-ink-900">{{ line.where }}</span>
        </NuxtLink>
        <p v-else class="flex items-center gap-3.5 border-b border-line-row py-[11px] text-[13.5px] text-ink-900 last:border-b-0" :data-cy="`watch-${line.key}`">
          <span class="w-7 shrink-0 font-semibold tabular-nums">{{ line.count }}</span>
          <span class="min-w-0 flex-1">{{ line.text }}<span v-if="line.detail" class="text-ink-muted2"> · {{ line.detail }}</span></span>
        </p>
      </template>
    </div>
  </section>
</template>
