<script setup lang="ts">
import { clinicDateOf } from '../../utils/clinicClock'
import { formatShift, parseShift, type ShiftRanges } from '../../utils/staffShifts'

// "Días con horario especial" on a practitioner's page: their hours on ONE
// date instead of their week's -- the Friday they never work but will this
// once, or a Tuesday they will not. Both are rows of shift_days
// (20261125125008), the same table the Turnos tab of the registro de jornada
// writes, and since that migration the calendar, online booking, the patient
// app, the staff app and the AI receptionist all read them.
//
// Saved as soon as it is added or removed, like everything on the redesigned
// page around it (canvas Ajustes 4): one hairline row, what it is in the «i»,
// and the days under it.
//
// A day they work can also take another weekday's special slots
// (shift_days.like_weekday, 20261221115204): the Wednesday opened "like a
// Thursday" offers online the first visits a Thursday does. Asked only where
// some appointment type is limited to set times online -- anywhere else there
// is nothing for it to change.
const props = defineProps<{ memberId: string; name: string }>()
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()
const { timeZone } = useAccountTimeZone()

interface DayRow { day: string; ranges: ShiftRanges; like_weekday: string | null }
const today = computed(() => clinicDateOf(new Date(), timeZone.value))
const days = ref<DayRow[]>([])
const loaded = ref(false)

async function load() {
  const { data } = await supabase
    .from('shift_days')
    .select('day, ranges, like_weekday')
    .eq('team_member_id', props.memberId)
    .gte('day', today.value)
    .order('day')
  days.value = (data as DayRow[] | null) ?? []
  loaded.value = true
}
// Whether any type is offered online only at set times: the only thing a
// day "like a Thursday" changes.
const hasSpecialSlots = ref(false)
async function loadSpecialSlots() {
  if (!store.accountId) return
  const { count } = await supabase
    .from('appointment_types')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', store.accountId)
    .is('archived_at', null)
    .not('online_booking_windows', 'is', null)
  hasSpecialSlots.value = (count ?? 0) > 0
}
onMounted(() => Promise.all([load(), loadSpecialSlots()]))

const weekdays = computed<[string, string][]>(() => [
  ['mon', t('a Monday', 'un lunes')],
  ['tue', t('a Tuesday', 'un martes')],
  ['wed', t('a Wednesday', 'un miércoles')],
  ['thu', t('a Thursday', 'un jueves')],
  ['fri', t('a Friday', 'un viernes')],
  ['sat', t('a Saturday', 'un sábado')],
  ['sun', t('a Sunday', 'un domingo')],
])
const likeLabel = (key: string | null) => weekdays.value.find(([k]) => k === key)?.[1] ?? ''

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

const adding = ref(false)
const saving = ref(false)
const form = reactive({ day: '', working: true, hours: '', like: '' })
function startAdding() {
  form.day = ''
  form.working = true
  form.hours = ''
  form.like = ''
  adding.value = true
}
const parsed = computed(() => (form.working ? parseShift(form.hours) : []))
const formProblem = computed(() => {
  if (!form.day) return t('Pick a day.', 'Elige un día.')
  if (form.day < today.value) return t('That day has passed.', 'Ese día ya ha pasado.')
  if (form.working && !form.hours.trim()) return t('Write the hours, e.g. 09:30-14:00.', 'Escribe el horario, por ejemplo 09:30-14:00.')
  if (form.working && !parsed.value) return t('Write it as 09:30-14:00, or 09:30-14:00, 16:00-20:00 for two stretches.', 'Escríbelo como 09:30-14:00, o 09:30-14:00, 16:00-20:00 si son dos tramos.')
  return ''
})
const replacing = computed(() => days.value.some((d) => d.day === form.day))

async function save() {
  if (formProblem.value || !parsed.value || !store.accountId) return
  saving.value = true
  const { error } = await supabase
    .from('shift_days')
    .upsert({ team_member_id: props.memberId, day: form.day, account_id: store.accountId, ranges: parsed.value, like_weekday: form.working && form.like ? form.like : null, updated_at: new Date().toISOString() })
  saving.value = false
  if (error) {
    showToast(t(`Could not save that day: ${error.message}`, `No se pudo guardar ese día: ${error.message}`), 'error', 8000)
    return
  }
  adding.value = false
  showToast(form.working ? t(`${props.name} works ${fmt(form.day)}.`, `${props.name} trabaja el ${fmt(form.day)}.`) : t(`${props.name} is off ${fmt(form.day)}.`, `${props.name} no trabaja el ${fmt(form.day)}.`))
  await load()
}

const removing = ref<string | null>(null)
async function remove(day: string) {
  removing.value = day
  const { error } = await supabase.from('shift_days').delete().eq('team_member_id', props.memberId).eq('day', day)
  removing.value = null
  if (error) {
    showToast(t(`Could not remove it: ${error.message}`, `No se pudo quitar: ${error.message}`), 'error', 8000)
    return
  }
  showToast(t('Back to their usual hours that day.', 'Ese día vuelve a su horario habitual.'))
  await load()
}

const button = 'h-8 touch:h-11 rounded-ctl px-2.5 text-[13px] text-ink-muted2 hover:bg-surface-subtle disabled:opacity-50'
const inputClass = UI_CONTROL_CLASS
</script>

<template>
  <div class="flex flex-col gap-2 border-t border-line-row py-2" data-cy="member-day-hours">
    <div class="flex min-h-[40px] flex-wrap items-center gap-x-4 gap-y-2">
      <span class="flex items-center gap-1 text-[14.5px] text-ink-900 sm:w-[260px] sm:shrink-0">
        {{ t('Days with different hours', 'Días con horario especial') }}
        <UiInfoTip :text="t('A day they work outside their usual hours, or one they do not work. Only that date changes: the calendar, online booking and the receptionist offer it as set here.', 'Un día que trabaja fuera de su horario, o uno que no trabaja. Solo cambia esa fecha: la agenda, la reserva online y la recepcionista lo ofrecen tal como lo pongas aquí.')" />
      </span>
      <span class="flex-1 text-[14px] text-ink-500">{{ days.length ? '' : t('None', 'Ninguno') }}</span>
      <button v-if="!adding" type="button" :class="button" :disabled="!loaded" data-cy="member-day-hours-add" @click="startAdding">{{ t('Add a day', 'Añadir un día') }}</button>
    </div>

    <ul v-if="days.length" class="flex flex-col sm:pl-[276px]">
      <li v-for="d in days" :key="d.day" class="flex flex-wrap items-center gap-2 py-1 text-[14px]" data-cy="member-day-hours-row">
        <span class="min-w-0 flex-1 first-letter:uppercase text-ink-900">{{ fmt(d.day) }}</span>
        <span v-if="d.ranges.length" class="text-ink-700">{{ formatShift(d.ranges) }}</span>
        <span v-if="d.ranges.length && d.like_weekday" class="text-ink-500" data-cy="member-day-hours-like">{{ t(`special slots like ${likeLabel(d.like_weekday)}`, `citas especiales como ${likeLabel(d.like_weekday)}`) }}</span>
        <span v-else class="text-ink-500">{{ t('Not working', 'No trabaja') }}</span>
        <button type="button" class="h-8 touch:h-11 rounded-ctl px-2.5 text-[13px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50" :disabled="removing === d.day" data-cy="member-day-hours-remove" @click="remove(d.day)">{{ t('Remove', 'Quitar') }}</button>
      </li>
    </ul>

    <form v-if="adding" class="flex flex-col gap-3 py-2 sm:pl-[276px]" data-cy="member-day-hours-form" @submit.prevent="save">
      <div class="flex flex-wrap items-end gap-3">
        <label class="flex flex-col gap-1 text-[13px] font-normal text-ink-700">
          {{ t('Day', 'Día') }}
          <input v-model="form.day" type="date" :min="today" :class="inputClass" data-cy="member-day-hours-day" />
        </label>
        <div class="flex gap-1.5" role="group" :aria-label="t('That day', 'Ese día')">
          <button
            type="button"
            class="h-9 touch:h-11 rounded-ctl border px-3 text-[13px] font-normal"
            :class="form.working ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-700'"
            :aria-pressed="form.working"
            data-cy="member-day-hours-working"
            @click="form.working = true"
          >
            {{ t('Works', 'Trabaja') }}
          </button>
          <button
            type="button"
            class="h-9 touch:h-11 rounded-ctl border px-3 text-[13px] font-normal"
            :class="!form.working ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-700'"
            :aria-pressed="!form.working"
            data-cy="member-day-hours-off"
            @click="form.working = false"
          >
            {{ t('Day off', 'No trabaja') }}
          </button>
        </div>
      </div>
      <label v-if="form.working" class="flex flex-col gap-1 text-[13px] font-normal text-ink-700">
        {{ t('Hours', 'Horario') }}
        <input v-model="form.hours" type="text" inputmode="numeric" placeholder="09:30-14:00" :class="[inputClass, 'w-full max-w-[320px]']" data-cy="member-day-hours-hours" />
        <span class="text-[12.5px] font-normal text-ink-muted">{{ t('Two stretches: 09:30-14:00, 16:00-20:00', 'Dos tramos: 09:30-14:00, 16:00-20:00') }}</span>
      </label>
      <label v-if="form.working && hasSpecialSlots" class="flex flex-col gap-1 text-[13px] font-normal text-ink-700">
        <span class="flex items-center gap-1">
          {{ t('Special slots', 'Citas especiales') }}
          <UiInfoTip :text="t('The times the appointment types limited to set hours are offered online that day. By default, those of the day of the week; choose another day to open them as on that one.', 'Las horas a las que se ofrecen online ese día los tipos de cita con horas fijas. Por defecto, las de ese día de la semana; elige otro día para abrirlas como en ese.')" />
        </span>
        <select v-model="form.like" :class="[inputClass, 'w-full max-w-[320px]']" data-cy="member-day-hours-like-select">
          <option value="">{{ t('As that day of the week', 'Como ese día de la semana') }}</option>
          <option v-for="[key, label] in weekdays" :key="key" :value="key">{{ t(`Like ${label}`, `Como ${label}`) }}</option>
        </select>
      </label>
      <p v-if="replacing && !formProblem" class="text-[13px] text-ink-700">{{ t('That day already has hours set: these replace them.', 'Ese día ya tiene un horario: este lo sustituye.') }}</p>
      <p v-if="formProblem && (form.day || form.hours)" class="text-[13px] text-danger-text" data-cy="member-day-hours-problem">{{ formProblem }}</p>
      <div class="flex gap-2">
        <UiBtn variant="primary" type="submit" :disabled="saving || !!formProblem" data-cy="member-day-hours-save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
        <button type="button" :class="button" @click="adding = false">{{ t('Cancel', 'Cancelar') }}</button>
      </div>
    </form>
  </div>
</template>
