<script setup lang="ts">
import { workdaySummary, forgottenDay, formatWorked, workdayClock, WORKDAY_STALE_HOURS, type WorkEntry } from '../../utils/workday'
import { addDaysToDate, clinicDateOf } from '../../utils/clinicClock'

// Registro de jornada, on My Day (web and app): the person's own clock.
// Entrada, pausa, vuelta, salida -- each one a call to clock_time(), which
// stamps the server's time; nothing here sends a time. A day left open is
// asked about under the buttons until it is answered (ForgottenOut.vue), and
// never takes them away: today can always be clocked.
//
// Shared by the web's My Day and the app's, so no account store: the caller
// passes who and where.
// `compact`: web My Day, where the day's visits come first. Once the person
// has clocked in today the card shrinks to one line with the same buttons --
// a full card of "0 h 00" stood above the schedule all day. Before the first
// clock-in, or with an earlier day left open, it stays the full card: then
// the clock is the thing to deal with.
// `inline`: the web My Day's page header. The clock is still one tap away, but
// it no longer takes a band of the screen above the patient -- in the middle
// of a day the practitioner opens My Day for the visit, not for the clock.
// `askTo`: where, with `inline`, the question about a forgotten clock-out goes
// when the header has a line of its own for it.
const props = defineProps<{ accountId: string; teamMemberId: string; timeZone: string; monthTo: string; compact?: boolean; inline?: boolean; askTo?: string }>()
const t = useT()
const supabase = useSupabaseClient()

const exempt = ref<boolean | null>(null)
const entries = ref<WorkEntry[]>([])
// Days whose missing salida has been sent and waits for an answer.
const asked = ref<Set<string>>(new Set())
const sent = ref('')
const busy = ref(false)
const error = ref('')
const now = ref(new Date())
let timer: ReturnType<typeof setInterval> | null = null

async function load() {
  // A week back: a Friday left open is still asked about on Monday.
  const since = addDaysToDate(clinicDateOf(new Date(), props.timeZone), -7)
  const [{ data: ex }, { data }, { data: waiting }] = await Promise.all([
    supabase.from('time_clock_exemptions').select('team_member_id').eq('team_member_id', props.teamMemberId).maybeSingle(),
    supabase.from('time_entries').select('id, kind, at, work_date').eq('team_member_id', props.teamMemberId).is('superseded_by', null).gte('work_date', since).order('at'),
    supabase.from('time_corrections').select('work_date').eq('team_member_id', props.teamMemberId).eq('status', 'pending').eq('kind', 'out').gte('work_date', since),
  ])
  exempt.value = !!ex
  entries.value = (data as WorkEntry[] | null) ?? []
  asked.value = new Set(((waiting as { work_date: string }[] | null) ?? []).map((c) => c.work_date))
  now.value = new Date()
}

onMounted(() => {
  load()
  timer = setInterval(() => { now.value = new Date() }, 30_000)
})
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
watch(() => props.teamMemberId, load)

// An earlier day never closed (forgottenDay): asked about until it is
// answered, whatever has been clocked since.
const forgotten = computed(() => forgottenDay(entries.value, clinicDateOf(now.value, props.timeZone), now.value))
const leftOpen = computed(() => (forgotten.value && !asked.value.has(forgotten.value.date) ? forgotten.value : null))
// The day shown: the one still going, or else today's (closed) one.
const day = computed(() => {
  const last = entries.value[entries.value.length - 1]
  const today = clinicDateOf(now.value, props.timeZone)
  const going = last && last.kind !== 'out' && forgotten.value?.date !== last.work_date && now.value.getTime() - Date.parse(last.at) <= WORKDAY_STALE_HOURS * 3600_000
  const date = going ? last.work_date : today
  const of = entries.value.filter((e) => e.work_date === date)
  return of.length ? workdaySummary(date, of, now.value) : null
})
const state = computed(() => day.value?.state ?? 'off')
const asBar = computed(() => props.compact && !!day.value && !leftOpen.value)

const detail = computed(() => {
  const d = day.value
  if (!d) return ''
  const clock = (at: string) => clockLabel(workdayClock(at, props.timeZone))
  const parts: string[] = []
  if (d.firstIn) parts.push(`${t('In', 'Entrada')} ${clock(d.firstIn)}`)
  for (const b of d.breaks) parts.push(`${t('Break', 'Pausa')} ${clock(b.start)}–${b.end ? clock(b.end) : '…'}`)
  if (d.lastOut) parts.push(`${t('Out', 'Salida')} ${clock(d.lastOut)}`)
  return parts.join(' · ')
})

async function answered(status: string) {
  sent.value = status === 'approved'
    ? t('Corrected. The original entry is kept beside it.', 'Corregido. El fichaje original se guarda al lado.')
    : t('Sent to the owner to approve.', 'Enviada al propietario para que la apruebe.')
  await load()
}

async function clock(kind: 'in' | 'break_start' | 'break_end' | 'out') {
  busy.value = true
  error.value = ''
  const { error: e } = await supabase.rpc('clock_time', { p_account_id: props.accountId, p_kind: kind })
  if (e) error.value = e.message
  await load()
  busy.value = false
}
</script>

<template>
  <!-- Inline (Mi Día's header): quiet. Monochrome ghost buttons, no border,
  grey only on hover; the state is a word and the hours, not a colour. -->
  <section
    v-if="exempt === false && inline"
    class="flex flex-wrap items-center gap-0.5"
    data-cy="clock-card"
    :data-state="state"
  >
    <span
      v-if="day"
      class="inline-flex h-9 items-center gap-1.5 px-2 text-[13px] text-ink-700 touch:h-11"
      :title="detail"
    >
      <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.5 1.5" stroke-linecap="round" /></svg>
      {{ state === 'working' ? t('Working', 'En jornada') : state === 'on_break' ? t('On a break', 'En pausa') : t('Clocked out', 'Salida') }}
      <span class="tabular-nums" data-cy="clock-worked">{{ formatWorked(day.workedMinutes) }}</span>
    </span>
    <span class="sr-only" data-cy="clock-detail">{{ detail }}</span>
    <UiBtn v-if="state === 'off'" variant="ghost" :disabled="busy" data-cy="clock-in" @click="clock('in')">
      <svg v-if="!day" class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.5 1.5" stroke-linecap="round" /></svg>
      {{ day ? t('Clock in again', 'Volver a fichar') : t('Clock in', 'Fichar entrada') }}
    </UiBtn>
    <template v-else>
      <UiBtn v-if="state === 'working'" variant="ghost" :disabled="busy" data-cy="clock-break" @click="clock('break_start')">{{ t('Break', 'Pausa') }}</UiBtn>
      <UiBtn v-else variant="ghost" :disabled="busy" data-cy="clock-back" @click="clock('break_end')">{{ t('Back', 'Vuelta') }}</UiBtn>
      <UiBtn variant="ghost" :disabled="busy" data-cy="clock-out" @click="clock('out')">{{ t('Clock out', 'Salida') }}</UiBtn>
    </template>
    <UiBtn variant="ghost" :to="monthTo" data-cy="clock-month">{{ t('My month', 'Mi mes') }}</UiBtn>
    <p v-if="error" role="alert" class="w-full text-[12px] text-ink-900">{{ error }}</p>
    <Teleport defer :to="askTo ?? 'body'" :disabled="!askTo">
      <TimeclockForgottenOut v-if="leftOpen" class="w-full" :class="askTo ? '' : 'px-2 pb-1'" :account-id="accountId" :team-member-id="teamMemberId" :time-zone="timeZone" :day="leftOpen" @sent="answered" />
      <p v-else-if="sent" role="status" class="w-full text-[13px] text-ink-700" :class="askTo ? '' : 'px-2 pb-1'" data-cy="forgotten-out-sent">{{ sent }}</p>
    </Teleport>
  </section>
  <section
    v-else-if="exempt === false && asBar"
    class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-line bg-surface px-4 py-2"
    data-cy="clock-card"
    :data-state="state"
  >
    <span class="tabular-nums text-[15px] font-normal text-ink-900" data-cy="clock-worked">{{ formatWorked(day?.workedMinutes ?? 0) }}</span>
    <span class="min-w-0 flex-1 truncate text-[12.5px] text-ink-muted" data-cy="clock-detail">
      {{ detail }}<template v-if="state === 'working'"> · {{ t('working', 'trabajando') }}</template><template v-else-if="state === 'on_break'"> · {{ t('on a break', 'en pausa') }}</template>
    </span>
    <div class="flex items-center gap-2">
      <UiBtn v-if="state === 'off'" variant="secondary" size="sm" :disabled="busy" data-cy="clock-in" @click="clock('in')">{{ t('Clock in again', 'Volver a fichar entrada') }}</UiBtn>
      <template v-else>
        <UiBtn v-if="state === 'working'" variant="secondary" size="sm" :disabled="busy" data-cy="clock-break" @click="clock('break_start')">{{ t('Break', 'Pausa') }}</UiBtn>
        <UiBtn v-else variant="secondary" size="sm" :disabled="busy" data-cy="clock-back" @click="clock('break_end')">{{ t('Back from break', 'Vuelta') }}</UiBtn>
        <UiBtn variant="secondary" size="sm" class="!text-danger-text" :disabled="busy" data-cy="clock-out" @click="clock('out')">{{ t('Clock out', 'Salida') }}</UiBtn>
      </template>
      <NuxtLink :to="monthTo" class="text-[12.5px] font-normal text-brand-text" data-cy="clock-month">{{ t('My month', 'Mi mes') }}</NuxtLink>
    </div>
    <p v-if="error" role="alert" class="w-full text-[12.5px] text-danger-text">{{ error }}</p>
    <p v-if="sent" role="status" class="w-full text-[13px] text-ink-700" data-cy="forgotten-out-sent">{{ sent }}</p>
  </section>
  <section v-else-if="exempt === false" class="rounded-card border border-line bg-surface p-4" data-cy="clock-card" :data-state="state">
    <div class="flex items-baseline justify-between gap-3">
      <p class="text-[13px] font-normal text-ink-muted">{{ t("Today's working time", 'Jornada de hoy') }}</p>
      <span class="tabular-nums text-[20px] font-semibold text-ink-900" data-cy="clock-worked">{{ formatWorked(day?.workedMinutes ?? 0) }}</span>
    </div>
    <p v-if="detail" class="mt-1 text-[12.5px] text-ink-muted" data-cy="clock-detail">
      {{ detail }}<template v-if="state === 'working'"> · {{ t('working', 'trabajando') }}</template><template v-else-if="state === 'on_break'"> · {{ t('on a break', 'en pausa') }}</template>
    </p>

    <div class="mt-3 flex gap-2">
      <UiBtn v-if="state === 'off'" variant="primary" size="lg" class="flex-1" :disabled="busy" data-cy="clock-in" @click="clock('in')">
        {{ day ? t('Clock in again', 'Volver a fichar entrada') : t('Clock in', 'Fichar entrada') }}
      </UiBtn>
      <template v-else>
        <UiBtn v-if="state === 'working'" variant="secondary" size="lg" class="flex-1" :disabled="busy" data-cy="clock-break" @click="clock('break_start')">{{ t('Break', 'Pausa') }}</UiBtn>
        <UiBtn v-else variant="secondary" size="lg" class="flex-1" :disabled="busy" data-cy="clock-back" @click="clock('break_end')">{{ t('Back from break', 'Vuelta') }}</UiBtn>
        <UiBtn variant="secondary" size="lg" class="flex-1 !text-danger-text" :disabled="busy" data-cy="clock-out" @click="clock('out')">{{ t('Clock out', 'Salida') }}</UiBtn>
      </template>
    </div>
    <p v-if="error" role="alert" class="mt-2 text-[12.5px] text-danger-text">{{ error }}</p>
    <TimeclockForgottenOut v-if="leftOpen" class="mt-3" :account-id="accountId" :team-member-id="teamMemberId" :time-zone="timeZone" :day="leftOpen" @sent="answered" />
    <p v-else-if="sent" role="status" class="mt-3 text-[13px] text-ink-700" data-cy="forgotten-out-sent">{{ sent }}</p>
    <p class="mt-3 text-[12px] text-ink-muted">
      {{ t('The time is the server\'s. Forgot to clock? Ask for a correction in', 'La hora la pone el servidor. ¿Olvidaste fichar? Pide una corrección en') }}
      <NuxtLink :to="monthTo" class="font-normal text-brand-text" data-cy="clock-month">{{ t('My month', 'Mi mes') }}</NuxtLink>.
    </p>
  </section>
</template>
