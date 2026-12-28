<script setup lang="ts">
import { workdaySummary, workdayClock, workEntryLabel, afterMidnight, correctionRefusal, type WorkEntry } from '../../utils/workday'
import { clinicDateOf, wallClockToUtc } from '../../utils/clinicClock'

// Correcting one clock entry: which one (or the one that is missing), the
// real time and why. For oneself it asks an owner; with `propose` an owner
// proposes it for somebody else, who has to accept. The original entry is
// kept either way (20261228183000_time_corrections_both_ways.sql).
//
// Without a `date` it asks for the day too. It reads that day's entries
// itself, so it works for a day of a month nobody has open.
//
// Shared by the web and the app, so no account store.
const props = defineProps<{ accountId: string; teamMemberId: string; timeZone: string; date?: string; propose?: boolean }>()
const emit = defineEmits<{ sent: [correction: { status: string; work_date: string }] }>()
const t = useT()
const supabase = useSupabaseClient()
const authedFetch = useAuthedFetch()

const today = clinicDateOf(new Date(), props.timeZone)
const day = ref(props.date ?? today)
const entries = ref<WorkEntry[]>([])
const target = ref('')
const time = ref('')
const reason = ref('')
const busy = ref(false)
const error = ref('')
const clock = (at: string) => workdayClock(at, props.timeZone)

let run = 0
async function load() {
  const mine = ++run
  const date = day.value
  const { data } = date
    ? await supabase.from('time_entries').select('id, kind, at, work_date').eq('team_member_id', props.teamMemberId).eq('work_date', date).is('superseded_by', null).order('at')
    : { data: [] }
  if (mine !== run) return
  entries.value = (data as WorkEntry[] | null) ?? []
  const d = workdaySummary(date, entries.value)
  // What is most likely wrong: the salida of a day left open, the entrada
  // of an empty one, else the day's first entry.
  if (!entries.value.length || d.open) {
    target.value = entries.value.length ? 'add:out' : 'add:in'
    time.value = ''
  } else {
    target.value = `fix:${d.entries[0]!.id}`
    time.value = clock(d.entries[0]!.at)
  }
}
watch(day, load, { immediate: true })
const fixing = computed(() => (target.value.startsWith('fix:') ? entries.value.find((e) => e.id === target.value.slice(4)) ?? null : null))
watch(target, () => { if (fixing.value) time.value = clock(fixing.value.at) })

async function send() {
  if (!day.value || !time.value || !reason.value.trim()) {
    error.value = t('Give the real time and say why.', 'Indica la hora real y el motivo.')
    return
  }
  const kind = fixing.value?.kind ?? target.value.slice(4)
  // The wall-clock time on that date, not midnight plus hours: on the day
  // the clocks change those differ by an hour (17:05 on 25 Oct was saved
  // as 16:05).
  const at = afterMidnight(kind, wallClockToUtc(day.value, time.value, props.timeZone), workdaySummary(day.value, entries.value).firstIn)
  busy.value = true
  error.value = ''
  try {
    const { correction } = await authedFetch<{ correction: { status: string; work_date: string } }>('/api/time-corrections', {
      method: 'POST',
      body: { teamMemberId: props.teamMemberId, workDate: day.value, kind, at: new Date(at).toISOString(), replacesEntryId: fixing.value?.id ?? null, reason: reason.value.trim() },
    })
    emit('sent', correction)
  } catch (e: any) {
    error.value = correctionRefusal(e?.data?.statusMessage, t)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="flex flex-col gap-3" data-cy="correction-form" @submit.prevent="send">
    <UiField v-if="!date" :label="t('Day', 'Día')"><UiInput v-model="day" type="date" :max="today" data-cy="correction-day" /></UiField>
    <UiField :label="t('What to fix', 'Qué corregir')">
      <UiSelect v-model="target" data-cy="correction-target">
        <option v-for="e in entries" :key="e.id" :value="`fix:${e.id}`">{{ workEntryLabel(e.kind, t) }} {{ clock(e.at) }}</option>
        <option v-for="k in ['in', 'break_start', 'break_end', 'out']" :key="k" :value="`add:${k}`">{{ t('Add a missing', 'Añadir que falta:') }} {{ workEntryLabel(k, t).toLowerCase() }}</option>
      </UiSelect>
    </UiField>
    <UiField :label="t('Real time', 'Hora real')"><UiInput v-model="time" type="time" data-cy="correction-time" /></UiField>
    <UiField :label="t('Reason', 'Motivo')"><UiInput v-model="reason" :placeholder="t('I forgot to clock out', 'Olvidé fichar la salida')" data-cy="correction-reason" /></UiField>
    <p v-if="propose" class="text-[12.5px] text-ink-muted">{{ t('They have to accept it. Until then their record stays as it is.', 'Tiene que aceptarla. Hasta entonces su registro no cambia.') }}</p>
    <p v-if="error" role="alert" class="text-[12.5px] text-danger-text" data-cy="correction-error">{{ error }}</p>
    <UiBtn type="submit" variant="primary" size="lg" :disabled="busy" data-cy="correction-send">{{ propose ? t('Send the proposal', 'Enviar la propuesta') : t('Send the correction', 'Enviar la corrección') }}</UiBtn>
  </form>
</template>
