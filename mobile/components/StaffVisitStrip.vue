<script setup lang="ts">
import { elapsedLabel, visitStrip } from '../utils/visitStrip'
import type { MyDayBoardVisit } from '../../utils/myDayBoard'

// Above the phone's tabs, on every screen: who is in the room («Empezar»), or
// the visit left open («Volver»). One tap from wherever the practitioner is,
// where it took going back to Mi día first. Nothing at all when there is
// neither, and not on a visit, which has its own bar at the bottom; on Mi día
// only the open visit, because its card already says who is in the room.
const t = useT()
const supabase = useSupabaseClient()
const route = useRoute()
const { context, restricted } = usePractitionerContext()
const { shown } = usePrivacyMode()
const { openVisit, open: markOpen, close } = useOpenVisit()
const { changed } = useStaffQuick()
const { keepMine, startVisit, starting } = useMyVisits()
const timeZone = computed(() => context.value?.timeZone || DEFAULT_CLINIC_TIMEZONE)

const clinicSteps = useCalendarClinicSettings(computed(() => context.value?.accountId ?? null))
const marksArrival = computed(() => (clinicSteps.settings.value.flowSteps as readonly string[]).includes('arrived'))

interface Row extends MyDayBoardVisit {
  clinic_id: string | null
  practitioner_id: string | null
  appointment_type_id: string | null
  patients: { first_name: string; last_name: string | null } | null
  visit_notes: { appointment_id: string }[] | null
}
const visits = ref<Row[]>([])
const now = ref(Date.now())

const signedOff = (v: { visit_notes: unknown[] | null }) => restricted('calendar_read_only') && !!v.visit_notes?.length
// Today's, theirs, and with the patient already in: opening it is starting it,
// wherever it was opened from. Looking at a later visit is not.
async function noteStarted(id: string, me: string) {
  const { data } = await supabase.from('appointments').select('status, starts_at, checked_in_at, practitioner_id, visit_notes(appointment_id)').eq('id', id).maybeSingle()
  if (!data || data.status !== 'booked' || !data.checked_in_at || data.practitioner_id !== me || signedOff(data)) return
  if (clinicDateOf(new Date(data.starts_at), timeZone.value) === clinicDateOf(new Date(), timeZone.value)) markOpen(id)
}

let run = 0
async function load() {
  const ctx = context.value
  if (!ctx) return
  const mine = ++run
  now.value = Date.now()
  await clinicSteps.ensure()
  // A visit on screen: read too, because opening it may be starting it.
  const onScreen = /^\/calendar\/([^/]+)$/.exec(route.path)?.[1]
  if (onScreen && onScreen !== openVisit.value?.id && marksArrival.value) await noteStarted(onScreen, ctx.teamMemberId)
  if (mine !== run) return
  const openId = openVisit.value?.id
  if (!openId && !marksArrival.value) {
    visits.value = []
    return
  }
  const { start, end } = localDay(new Date(), timeZone.value)
  const arrived = `and(checked_in_at.not.is.null,or(practitioner_id.eq.${ctx.teamMemberId},practitioner_id.is.null))`
  const { data, error } = await supabase
    .from('appointments')
    .select('id, clinic_id, starts_at, status, checked_in_at, flow_with_practitioner_at, practitioner_id, appointment_type_id, patients(first_name, last_name), visit_notes(appointment_id)')
    .eq('account_id', ctx.accountId)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .gte('starts_at', start.toISOString())
    .lt('starts_at', end.toISOString())
    .or([openId && `id.eq.${openId}`, marksArrival.value && arrived].filter(Boolean).join(','))
    .limit(100)
  // Unread is not "nobody": what was there stays until it can be read again.
  if (mine !== run || error) return
  const rows = (data ?? []) as unknown as Row[]
  const open = rows.find((r) => r.id === openId)
  // Finished, cancelled or from another day: there is nothing to go back to.
  // A role that cannot complete a visit is done with it once its note is in.
  if (openId && (!open || signedOff(open))) close(openId)
  const others = await keepMine(rows.filter((r) => r.id !== openId))
  if (mine !== run) return
  visits.value = open ? [open, ...others] : others
}

watch([() => context.value?.teamMemberId, () => route.path, () => openVisit.value?.id, changed], () => void load(), { immediate: true })
let timer: ReturnType<typeof setInterval> | null = null
const onVisible = () => { if (document.visibilityState === 'visible') void load() }
onMounted(() => {
  timer = setInterval(onVisible, 60_000)
  document.addEventListener('visibilitychange', onVisible)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
  document.removeEventListener('visibilitychange', onVisible)
})

const strip = computed(() => {
  // On a visit, or while one is being placed on the agenda, the bottom is taken.
  if (/^\/calendar\/./.test(route.path) || route.query.place === '1') return null
  const charted = new Set(visits.value.filter((v) => v.visit_notes?.length).map((v) => v.id))
  const s = visitStrip(visits.value, { openId: openVisit.value?.id ?? null, marksArrival: marksArrival.value, charted })
  return s?.kind === 'room' && route.path === '/my-day' ? null : s
})
const line = computed(() => {
  const s = strip.value
  if (!s) return ''
  if (s.kind === 'open') return `${t('Visit open', 'Visita abierta')} · ${elapsedLabel(openVisit.value?.at ?? now.value, now.value)}`
  const at = clockLabel(clinicTimeLabel(new Date(s.visit.checked_in_at!), timeZone.value))
  return t(`In the room since ${at}`, `En sala desde las ${at}`)
})
const name = computed(() => {
  const p = strip.value?.visit.patients
  return p ? shown(fullNameOf(p)) : t('Patient', 'Paciente')
})
async function go() {
  const s = strip.value
  if (!s) return
  if (s.kind === 'open') return void navigateTo(`/calendar/${s.visit.id}`)
  if (!(await startVisit(s.visit))) void load()
}
</script>

<template>
  <div v-if="strip" class="flex shrink-0 items-center gap-3 border-t border-line-divider bg-surface py-2 pl-5 pr-4" data-cy="visit-strip" :data-kind="strip.kind">
    <div class="min-w-0 flex-1">
      <p class="truncate text-[13px] tabular-nums text-ink-muted">{{ line }}</p>
      <p class="truncate text-[17px] font-medium leading-snug text-ink-900">{{ name }}</p>
    </div>
    <button type="button" class="h-[46px] shrink-0 rounded-[12px] bg-ink-900 px-5 text-[16px] font-medium text-surface active:opacity-80 disabled:opacity-60" :disabled="starting" :aria-label="`${strip.kind === 'open' ? t('Go back to the visit', 'Volver a la visita') : t('Start visit', 'Empezar visita')}: ${name}`" data-cy="visit-strip-go" @click="go">
      {{ strip.kind === 'open' ? t('Go back', 'Volver') : t('Start', 'Empezar') }}
    </button>
  </div>
</template>
