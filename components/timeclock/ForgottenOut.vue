<script setup lang="ts">
import { afterMidnight, correctionRefusal, workdayClock, type WorkdaySummary } from '../../utils/workday'
import { addDaysToDate, clinicDateOf, wallClockToUtc } from '../../utils/clinicClock'
import { loadShiftEnd } from '../../composables/useShiftEnd'

// "Ayer no fichaste la salida. ¿A qué hora saliste?", on My Day until it is
// answered: the correction most people need, in one line, with the end of
// their shift already filled in. It asks an owner like any other correction
// and never stands in the way of clocking in today (ClockCard.vue).
const props = defineProps<{ accountId: string; teamMemberId: string; timeZone: string; day: WorkdaySummary }>()
const emit = defineEmits<{ sent: [status: string] }>()
const t = useT()
const { preference: lang } = useLang()
const supabase = useSupabaseClient()
const authedFetch = useAuthedFetch()

const time = ref('')
const busy = ref(false)
const error = ref('')
const id = useId()
const lastAt = computed(() => props.day.entries[props.day.entries.length - 1]!.at)
const momentOf = (hhmm: string) => afterMidnight('out', wallClockToUtc(props.day.date, hhmm, props.timeZone), props.day.firstIn)

watch(() => props.day.date, async (date) => {
  time.value = ''
  const end = await loadShiftEnd(supabase, { accountId: props.accountId, teamMemberId: props.teamMemberId, date }).catch(() => null)
  // Only when it can be true: a shift that ended before their last entry was not when they left.
  if (end && !time.value && date === props.day.date && wallClockToUtc(date, end, props.timeZone) > Date.parse(lastAt.value)) time.value = end
}, { immediate: true })

const question = computed(() => {
  if (props.day.date === addDaysToDate(clinicDateOf(new Date(), props.timeZone), -1)) return t("You didn't clock out yesterday. What time did you leave?", 'Ayer no fichaste la salida. ¿A qué hora saliste?')
  const day = new Date(`${props.day.date}T12:00:00Z`).toLocaleDateString(uiLocaleTag(lang.value), { weekday: 'long', day: 'numeric', timeZone: 'UTC' })
  return t(`You didn't clock out on ${day}. What time did you leave?`, `El ${day} no fichaste la salida. ¿A qué hora saliste?`)
})

async function send() {
  if (!time.value) return
  const at = momentOf(time.value)
  if (at <= Date.parse(lastAt.value)) {
    const last = clockLabel(workdayClock(lastAt.value, props.timeZone))
    error.value = t(`Your last entry that day is at ${last}. It has to be later.`, `Tu último fichaje de ese día es a las ${last}. Tiene que ser más tarde.`)
    return
  }
  busy.value = true
  error.value = ''
  try {
    const { correction } = await authedFetch<{ correction: { status: string } }>('/api/time-corrections', {
      method: 'POST',
      body: { workDate: props.day.date, kind: 'out', at: new Date(at).toISOString(), reason: t('I forgot to clock out', 'Olvidé fichar la salida') },
    })
    emit('sent', correction.status)
  } catch (e: any) {
    error.value = correctionRefusal(e?.data?.statusMessage, t)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="flex flex-wrap items-center gap-2" data-cy="forgotten-out" :data-date="day.date" @submit.prevent="send">
    <label :for="id" class="text-[13px] text-ink-900">{{ question }}</label>
    <UiInput :id="id" v-model="time" type="time" size="sm" class="!w-[110px]" data-cy="forgotten-out-time" />
    <UiBtn type="submit" size="sm" :disabled="busy || !time" data-cy="forgotten-out-send">{{ t('Send', 'Enviar') }}</UiBtn>
    <p v-if="error" role="alert" class="w-full text-[12.5px] text-danger-text">{{ error }}</p>
  </form>
</template>
