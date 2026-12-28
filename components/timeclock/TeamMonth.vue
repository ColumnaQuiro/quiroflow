<script setup lang="ts">
import { workdaysOf, formatWorked, workdayClock, workdayWeekStart, workdayMonthBounds, workEntryLabel, type WorkEntry, type WorkdaySummary } from '../../utils/workday'
import { clinicDateOf } from '../../utils/clinicClock'

// Registro de jornada, the owners' view (/jornada): the team's month, the
// corrections waiting for them, and one person's days in detail with every
// correction beside the entry it replaced. Owners only -- RLS shows anyone
// else just their own rows, and decide_time_correction refuses them.
//
// Who does not have to clock (an autónomo renting a room) is excluded here,
// per person: their clock disappears from My Day and they leave the export.
//
// With `memberId` it is one person's month only (Personal › their file ›
// Jornada): no team table, just their days and their own corrections.
const props = defineProps<{ accountId: string; timeZone: string; month: string; memberId?: string }>()
const t = useT()
const { preference: lang } = useLang()
const supabase = useSupabaseClient()
const store = useAccountStore()
const me = computed(() => store.teamMember?.id ?? null)

interface Member { id: string; full_name: string; is_practitioner: boolean; role: string; deleted_at: string | null }
interface Entry extends WorkEntry { team_member_id: string; superseded_by: string | null; correction_id: string | null }
interface Correction { id: string; team_member_id: string; work_date: string; kind: string; at: string; reason: string; status: string; replaces_entry_id: string | null; requested_at: string; decided_by: string | null; decided_at: string | null; proposed_by: string | null }

const members = ref<Member[]>([])
const exempt = ref<Set<string>>(new Set())
const entries = ref<Entry[]>([])
const corrections = ref<Correction[]>([])
const selected = ref<string | null>(null)
const loaded = ref(false)
const error = ref('')

const today = computed(() => clinicDateOf(new Date(), props.timeZone))
const bounds = computed(() => workdayMonthBounds(props.month))

async function load() {
  const from = [bounds.value.first, workdayWeekStart(today.value)].sort()[0]!
  const [{ data: ms }, { data: ex }, { data: es }, { data: cs }] = await Promise.all([
    // One person's file shows them after they have left too: their registro is kept.
    props.memberId
      ? supabase.from('team_members').select('id, full_name, is_practitioner, role, deleted_at').eq('id', props.memberId)
      : supabase.from('team_members').select('id, full_name, is_practitioner, role, deleted_at').is('deleted_at', null).order('full_name'),
    supabase.from('time_clock_exemptions').select('team_member_id'),
    supabase.from('time_entries').select('id, team_member_id, kind, at, work_date, superseded_by, correction_id').gte('work_date', from).lte('work_date', bounds.value.last).order('at'),
    supabase.from('time_corrections').select('id, team_member_id, work_date, kind, at, reason, status, replaces_entry_id, requested_at, decided_by, decided_at, proposed_by').gte('work_date', bounds.value.first).lte('work_date', bounds.value.last),
  ])
  const only = (id: string) => !props.memberId || id === props.memberId
  members.value = ((ms as Member[] | null) ?? []).filter((m) => only(m.id))
  exempt.value = new Set(((ex as { team_member_id: string }[] | null) ?? []).map((r) => r.team_member_id))
  entries.value = (es as Entry[] | null) ?? []
  corrections.value = (cs as Correction[] | null) ?? []
  if (props.memberId) selected.value = props.memberId
  else if (!selected.value || !members.value.some((m) => m.id === selected.value)) selected.value = members.value.find((m) => !exempt.value.has(m.id))?.id ?? null
  loaded.value = true
}
onMounted(load)
watch(() => props.month, load)

const name = (id: string | null) => members.value.find((m) => m.id === id)?.full_name ?? '—'
const clock = (at: string) => clockLabel(workdayClock(at, props.timeZone))
const locale = computed(() => uiLocaleTag(lang.value))
// Only the first letter: `capitalize` raised the month too ("Vie, 6 Nov"),
// and Spanish writes months in lower case.
const dayLabel = (date: string) => {
  const s = new Date(`${date}T12:00:00Z`).toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  return s.charAt(0).toUpperCase() + s.slice(1)
}

const inForce = computed(() => entries.value.filter((e) => !e.superseded_by))
function daysOf(memberId: string): WorkdaySummary[] {
  return workdaysOf(inForce.value.filter((e) => e.team_member_id === memberId))
}

const rows = computed(() => members.value.map((m) => {
  const all = daysOf(m.id)
  const month = all.filter((d) => d.date >= bounds.value.first && d.date <= bounds.value.last)
  const weekStart = workdayWeekStart(today.value)
  const todayDay = all.find((d) => d.date === today.value) ?? all.find((d) => d.open && !d.missingOut) ?? null
  return {
    member: m,
    exempt: exempt.value.has(m.id),
    today: todayDay,
    week: all.filter((d) => d.date >= weekStart && d.date <= today.value).reduce((s, d) => s + d.workedMinutes, 0),
    month: month.reduce((s, d) => s + d.workedMinutes, 0),
    days: month.length,
  }
}))

function todaySpan(d: WorkdaySummary | null) {
  if (!d) return '—'
  const start = d.firstIn ? clock(d.firstIn) : '?'
  if (d.state === 'working') return `${start} – ${t('ongoing', 'en curso')}`
  if (d.state === 'on_break') return `${start} – ${t('on a break', 'en pausa')}`
  return `${start} – ${d.lastOut ? clock(d.lastOut) : '?'}`
}
// The tones of the clock card on My Day: a break is amber there, not indigo.
function statePill(d: WorkdaySummary | null): { label: string; tone: 'success' | 'warning' | 'neutral' } | null {
  if (d?.state === 'working') return { label: t('Working', 'Trabajando'), tone: 'success' }
  if (d?.state === 'on_break') return { label: t('On a break', 'En pausa'), tone: 'warning' }
  if (d && !d.open) return { label: t('Clocked out', 'Salida fichada'), tone: 'neutral' }
  return null
}

// ---- one person's month
const detailDays = computed(() => (selected.value ? daysOf(selected.value).filter((d) => d.date >= bounds.value.first && d.date <= bounds.value.last) : []))
function notesFor(date: string) {
  return corrections.value.filter((c) => c.team_member_id === selected.value && c.work_date === date)
}
function replacedAt(c: Correction) {
  const e = c.replaces_entry_id ? entries.value.find((x) => x.id === c.replaces_entry_id) : null
  return e ? clock(e.at) : null
}
function breaksOf(d: WorkdaySummary) {
  return d.breaks.map((b) => `${clock(b.start)}–${b.end ? clock(b.end) : '?'}`).join(', ')
}

// ---- an owner correcting somebody's entry: they propose it, and the person
// accepts (their own, an owner corrects from here in one go). 'any' is the
// button above the days, where the form asks for the day.
const waiting = ref<{ load: () => Promise<void> } | null>(null)
const correcting = ref<string | null>(null)
const sent = ref('')
const isMe = computed(() => selected.value === me.value)
watch([selected, () => props.month], () => {
  correcting.value = null
  sent.value = ''
})
function correct(date: string) {
  sent.value = ''
  correcting.value = correcting.value === date ? null : date
}
async function onSent(c: { status: string }) {
  correcting.value = null
  sent.value = c.status === 'approved'
    ? t('Corrected. The original entry is kept beside it.', 'Corregido. El fichaje original se guarda al lado.')
    : t(`Sent to ${name(selected.value)} to accept.`, `Enviada a ${name(selected.value)} para que la acepte.`)
  await Promise.all([load(), waiting.value?.load()])
}

async function setExempt(memberId: string, value: boolean) {
  error.value = ''
  const { error: e } = value
    ? await supabase.from('time_clock_exemptions').insert({ team_member_id: memberId, account_id: props.accountId })
    : await supabase.from('time_clock_exemptions').delete().eq('team_member_id', memberId)
  if (e) error.value = e.message
  await load()
}

const selectedRow = computed(() => rows.value.find((r) => r.member.id === selected.value) ?? null)
const th = 'whitespace-nowrap px-3 py-2 text-left text-[12.5px] font-normal text-ink-muted'
const td = 'border-t border-line-divider px-3 py-2.5 text-[13px] text-ink-900'
</script>

<template>
  <div class="flex flex-col gap-4" data-cy="team-month">
    <p v-if="error" role="alert" class="text-[12.5px] text-danger-text">{{ error }}</p>

    <TimeclockCorrectionsPending ref="waiting" :account-id="accountId" :time-zone="timeZone" :member-id="memberId" @decided="load" />

    <section class="overflow-x-auto rounded-card border border-line bg-surface">
      <table class="w-full border-collapse">
        <thead>
          <tr>
            <th :class="th">{{ t('Person', 'Persona') }}</th>
            <th :class="th">{{ t('Today', 'Hoy') }}</th>
            <th :class="th">{{ t('This week', 'Esta semana') }}</th>
            <th :class="th">{{ t('This month', 'Este mes') }}</th>
            <th :class="th">{{ t('Days', 'Días') }}</th>
            <th :class="th">{{ t('Status', 'Estado') }}</th>
          </tr>
        </thead>
        <tbody v-if="!loaded" aria-busy="true">
          <tr v-for="i in 3" :key="i">
            <td v-for="j in 6" :key="j" :class="td"><UiSkeleton class="h-3.5 rounded-ctlSm" :class="j === 1 ? 'w-28' : 'w-14'" /></td>
          </tr>
        </tbody>
        <tbody v-else>
          <tr
            v-for="r in rows"
            :key="r.member.id"
            class="cursor-pointer"
            :class="selected === r.member.id ? 'bg-brand-tint' : 'hover:bg-surface-subtle'"
            data-cy="team-month-row"
            :data-member="r.member.full_name"
            @click="selected = r.member.id"
          >
            <!-- The row is clickable for a mouse; the name is the button a
            keyboard reaches. -->
            <td :class="td">
              <button type="button" class="whitespace-nowrap text-left font-normal focus-visible:underline focus-visible:outline-none" :aria-pressed="selected === r.member.id" @click.stop="selected = r.member.id">{{ r.member.full_name }}</button>
            </td>
            <template v-if="r.exempt">
              <td :class="td" colspan="4" class="text-ink-muted">{{ t("Doesn't clock (excluded)", 'No ficha (excluido)') }}</td>
              <td :class="td" />
            </template>
            <template v-else>
              <td :class="td" class="whitespace-nowrap tabular-nums">{{ todaySpan(r.today) }}</td>
              <td :class="td" class="whitespace-nowrap tabular-nums">{{ formatWorked(r.week) }}</td>
              <td :class="td" class="whitespace-nowrap tabular-nums" data-cy="team-month-total">{{ formatWorked(r.month) }}</td>
              <td :class="td" class="tabular-nums">{{ r.days }}</td>
              <td :class="td"><UiPill v-if="statePill(r.today)" :tone="statePill(r.today)!.tone" :dot="statePill(r.today)!.tone === 'success'" class="whitespace-nowrap">{{ statePill(r.today)!.label }}</UiPill></td>
            </template>
          </tr>
        </tbody>
      </table>
    </section>

    <section v-if="selectedRow" class="rounded-card border border-line bg-surface px-4 py-3" data-cy="team-month-detail">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-[14.5px] font-semibold text-ink-900">{{ selectedRow.member.full_name }} · {{ t('the month in detail', 'detalle del mes') }}</h2>
        <label class="flex items-center gap-2 text-[12.5px] text-ink-muted">
          <input type="checkbox" :checked="selectedRow.exempt" data-cy="team-month-exempt" @change="setExempt(selectedRow.member.id, ($event.target as HTMLInputElement).checked)" />
          {{ t("Doesn't have to clock (self-employed)", 'No tiene que fichar (autónomo)') }}
        </label>
      </div>
      <!-- Somebody who has left cannot accept a correction any more. -->
      <UiBtn v-if="!selectedRow.member.deleted_at" class="mt-2" size="sm" data-cy="team-month-correct-any" :aria-expanded="correcting === 'any'" @click="correct('any')">{{ t('Correct an entry', 'Corregir un fichaje') }}</UiBtn>
      <TimeclockCorrectionForm v-if="correcting === 'any'" :key="selectedRow.member.id" class="mt-3 max-w-md" :propose="!isMe" :account-id="accountId" :team-member-id="selectedRow.member.id" :time-zone="timeZone" @sent="onSent" />
      <p v-if="sent" role="status" class="mt-2 text-[13px] text-ink-700" data-cy="team-correction-sent">{{ sent }}</p>
      <table v-if="detailDays.length" class="mt-2 w-full border-collapse">
        <thead>
          <tr>
            <th :class="th">{{ t('Day', 'Día') }}</th>
            <th :class="th">{{ t('In', 'Entrada') }}</th>
            <th :class="th">{{ t('Breaks', 'Pausas') }}</th>
            <th :class="th">{{ t('Out', 'Salida') }}</th>
            <th :class="th">{{ t('Total', 'Total') }}</th>
            <th :class="th">{{ t('Notes', 'Notas') }}</th>
            <th :class="th"><span class="sr-only">{{ t('Correct', 'Corregir') }}</span></th>
          </tr>
        </thead>
        <tbody>
          <template v-for="d in detailDays" :key="d.date">
          <tr data-cy="team-month-day" :data-date="d.date">
            <td :class="td" class="whitespace-nowrap">{{ dayLabel(d.date) }}</td>
            <td :class="td" class="tabular-nums">{{ d.firstIn ? clock(d.firstIn) : '—' }}</td>
            <td :class="td" class="whitespace-nowrap tabular-nums">{{ breaksOf(d) || '—' }}</td>
            <td :class="td" class="tabular-nums">{{ d.lastOut ? clock(d.lastOut) : '—' }}</td>
            <td :class="td" class="whitespace-nowrap tabular-nums">{{ d.open ? '—' : formatWorked(d.workedMinutes) }}</td>
            <td :class="td" class="min-w-[12rem] text-[12.5px] text-ink-muted">
              <UiPill v-if="d.missingOut" tone="warning" class="mb-1 mr-1">{{ t('No clock-out', 'Sin salida') }}</UiPill>
              <span v-for="c in notesFor(d.date)" :key="c.id" class="block" data-cy="team-month-note">
                <template v-if="c.status === 'pending'"><UiPill tone="warning">{{ t('Correction pending', 'Corrección pendiente') }}</UiPill></template>
                <template v-else>
                  {{ c.status === 'approved' ? t('Corrected', 'Corregida') : t('Correction rejected', 'Corrección rechazada') }}:
                  {{ workEntryLabel(c.kind, t).toLowerCase() }} {{ clock(c.at) }}<template v-if="replacedAt(c)"> ({{ t('was', 'antes') }} {{ replacedAt(c) }})</template>
                  · {{ c.proposed_by ? t(`proposed by ${name(c.proposed_by)}`, `propuesta por ${name(c.proposed_by)}`) : t('asked', 'pedida') }} «{{ c.reason }}» · {{ name(c.decided_by) }}
                </template>
              </span>
            </td>
            <td :class="td" class="text-right"><UiBtn v-if="!selectedRow.member.deleted_at" size="sm" variant="ghost" data-cy="team-month-correct" :aria-label="`${t('Correct', 'Corregir')} ${dayLabel(d.date)}`" @click="correct(d.date)">{{ t('Correct', 'Corregir') }}</UiBtn></td>
          </tr>
          <tr v-if="correcting === d.date">
            <td colspan="7" class="pb-4 pt-1"><TimeclockCorrectionForm class="max-w-md" :propose="!isMe" :account-id="accountId" :team-member-id="selectedRow.member.id" :time-zone="timeZone" :date="d.date" @sent="onSent" /></td>
          </tr>
          </template>
        </tbody>
      </table>
      <p v-else class="mt-2 text-[13px] text-ink-muted">{{ t('Nothing clocked this month.', 'Nada fichado este mes.') }}</p>
      <p class="mt-2.5 text-[12px] text-ink-muted">{{ t('Records are kept for four years and never deleted: every correction stays beside the original entry, with who asked for it and who approved it.', 'Los registros se guardan 4 años y no se borran: cada corrección queda al lado del fichaje original, con quién la pidió y quién la aprobó.') }}</p>
    </section>
  </div>
</template>
