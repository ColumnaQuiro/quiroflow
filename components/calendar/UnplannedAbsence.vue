<script setup lang="ts">
import { formatPhoneDisplay } from '../../utils/phone'

// "Ausencia imprevista": a practitioner is off (ill, an emergency) for a day
// or a few, and every visit they had has to go somewhere -- in one go rather
// than visit by visit. Opened from the Calendar's toolbar.
//
//   1. Who and which days. Their booked visits in that range are listed.
//   2. Either move them to a colleague -- each one only if that colleague is
//      free then (no visit, no block); the rest stay as they were and are
//      listed -- or cancel them, the way the Calendar's cancel step does
//      (status only if not already cancelled, then the clinic's
//      appointment.cancelled automations, which tell the patient; a bono
//      session already drawn on it goes back to the bono). No fee,
//      and nothing is offered to the waitlist: the slots are not free, the
//      practitioner is away.
//   3. Their calendar is blocked for those days first ("Ausencia imprevista"),
//      so online booking and the waitlist do not hand the same hours out.
//
// What was done is listed at the end, with a phone number beside each
// cancelled visit for anyone the automations will not reach.
const emit = defineEmits<{ close: []; done: [] }>()
// Opened from an approved leave request (the Turnos tab): who and which days
// are already known, and the calendar is already blocked for them
// (decide_staff_absence), so it is not blocked twice.
const props = defineProps<{ prefill?: { who: string; from: string; to: string; alreadyBlocked?: boolean } | null }>()
const t = useT()

const supabase = useSupabaseClient()
const teamDir = useTeamDirectory()
const store = useAccountStore()
const { fire } = useAutomations()

interface Member { id: string; full_name: string }
interface Visit { id: string; starts_at: string; ends_at: string; clinic_id: string; patient_id: string | null; patients: { first_name: string; last_name: string | null } | null; appointment_types: { name: string } | null }

const today = new Date()
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const practitioners = ref<Member[]>([])
const who = ref(props.prefill?.who ?? '')
const from = ref(props.prefill?.from ?? iso(today))
const to = ref(props.prefill?.to ?? iso(today))
const visits = ref<Visit[] | null>(null)
const picked = ref<Set<string>>(new Set())
const action = ref<'move' | 'cancel'>('move')
const substitute = ref('')
const busy = ref(false)
const error = ref('')
// null when it could not be read: neither "they are told" nor "they are not".
const notifiesOnCancel = ref<boolean | null>(null)
const loadingVisits = ref(false)
const loadFailed = ref(false)
const result = ref<{ moved: Visit[]; cancelled: Visit[]; kept: { visit: Visit; why: string }[]; bonoNotReturned: Visit[]; phones: Map<string, string> } | null>(null)

async function start() {
  loadFailed.value = false
  const [{ data: team, error: teamError }, { count, error: rulesError }] = await Promise.all([
    teamDir.read('practitioners'),
    supabase.from('automation_rules').select('id', { count: 'exact', head: true }).eq('trigger->>subject', 'appointment').eq('trigger->>moment', 'cancelled').eq('enabled', true),
  ])
  practitioners.value = (team as Member[] | null) ?? []
  notifiesOnCancel.value = rulesError ? null : (count ?? 0) > 0
  if (teamError) loadFailed.value = true
  else await load()
}
onMounted(start)

// The days, from local midnight to the midnight after the last, as the
// Calendar's own "whole day" block reads them.
const range = computed(() => {
  const start = new Date(`${from.value}T00:00`)
  const end = new Date(`${to.value}T00:00`)
  end.setDate(end.getDate() + 1)
  return { start, end }
})

// Only the newest answer counts: the list of whoever was picked before must
// never sit under the name of whoever is picked now.
let run = 0
async function load() {
  const mine = ++run
  error.value = ''
  result.value = null
  visits.value = null
  loadFailed.value = false
  loadingVisits.value = false
  if (!who.value || !from.value || !to.value || to.value < from.value) return
  loadingVisits.value = true
  const { data, error: visitsError } = await supabase
    .from('appointments')
    .select('id, starts_at, ends_at, clinic_id, patient_id, patients(first_name, last_name), appointment_types(name)')
    .eq('practitioner_id', who.value)
    .eq('status', 'booked')
    .is('deleted_at', null)
    // A place in a group class keeps its class's time and practitioner (the
    // appointments_class_place trigger): the class is handled from its own
    // panel, not moved place by place.
    .is('class_session_id', null)
    .gte('starts_at', range.value.start.toISOString())
    .lt('starts_at', range.value.end.toISOString())
    .order('starts_at')
  if (mine !== run) return
  loadingVisits.value = false
  if (visitsError) {
    loadFailed.value = true
    return
  }
  visits.value = (data as unknown as Visit[] | null) ?? []
  picked.value = new Set(visits.value.map((v) => v.id))
}
watch([who, from, to], load)
// Whoever was picked as the substitute may now be the one who is away.
watch(who, (id) => {
  if (substitute.value === id) substitute.value = ''
})

const colleagues = computed(() => practitioners.value.filter((p) => p.id !== who.value))
const chosen = computed(() => (visits.value ?? []).filter((v) => picked.value.has(v.id)))
const retry = () => (practitioners.value.length ? load() : start())
function toggle(id: string, on: boolean) {
  const next = new Set(picked.value)
  if (on) next.add(id)
  else next.delete(id)
  picked.value = next
}

const name = (v: Visit) => fullNameOf(v.patients)
const when = (iso: string) => new Date(iso).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'short', day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' })

interface Taken { starts_at: string; ends_at: string }
/** The colleague's own visits and blocks across the days (a room's own block is not theirs), or null when they could not be read. */
async function readColleague(): Promise<Taken[] | null> {
  const [theirs, blocks] = await Promise.all([
    supabase.from('appointments').select('starts_at, ends_at').eq('practitioner_id', substitute.value).neq('status', 'cancelled').is('deleted_at', null).lt('starts_at', range.value.end.toISOString()).gt('ends_at', range.value.start.toISOString()),
    supabase.from('availability_blocks').select('starts_at, ends_at, practitioner_id').or(`practitioner_id.eq.${substitute.value},and(practitioner_id.is.null,room_id.is.null)`).lt('starts_at', range.value.end.toISOString()).gt('ends_at', range.value.start.toISOString()),
  ])
  if (theirs.error || blocks.error) return null
  return [...((theirs.data as Taken[] | null) ?? []), ...((blocks.data as Taken[] | null) ?? [])]
}

async function apply() {
  if (busy.value || !chosen.value.length || (action.value === 'move' && !substitute.value)) return
  busy.value = true
  error.value = ''
  const absent = practitioners.value.find((p) => p.id === who.value)
  // Read before anything is written: taken for an empty diary, a failed read
  // put every visit on top of the colleague's own.
  const busySlots = action.value === 'move' ? await readColleague() : []
  if (!busySlots) {
    busy.value = false
    error.value = t("The colleague's diary could not be read, so nothing has been moved or blocked. Try again.", 'No se ha podido leer la agenda del compañero, así que no se ha movido ni bloqueado nada. Vuelve a intentarlo.')
    return
  }
  // 1. Block their calendar for the days, in every clinic they had visits in
  //    (and the one on screen), before anything is freed.
  const clinicIds = [...new Set([...(visits.value ?? []).map((v) => v.clinic_id), store.currentClinicId].filter(Boolean) as string[])]
  const { error: blockError } = props.prefill?.alreadyBlocked ? { error: null } : await supabase.from('availability_blocks').insert(
    clinicIds.map((clinicId) => ({
      account_id: store.accountId!,
      clinic_id: clinicId,
      practitioner_id: who.value,
      room_id: null,
      starts_at: range.value.start.toISOString(),
      ends_at: range.value.end.toISOString(),
      note: t(`Unplanned absence${absent ? ` · ${absent.full_name}` : ''}`, `Ausencia imprevista${absent ? ` · ${absent.full_name}` : ''}`),
      created_by: store.teamMember?.id,
    })) as never,
  )
  if (blockError) {
    busy.value = false
    error.value = blockError.message
    return
  }

  const moved: Visit[] = []
  const cancelled: Visit[] = []
  const kept: { visit: Visit; why: string }[] = []
  const bonoNotReturned: Visit[] = []
  const refused = t('it could not be changed', 'no se ha podido cambiar')
  if (action.value === 'move') {
    for (const v of chosen.value) {
      const clash = busySlots.some((b) => b.starts_at < v.ends_at && b.ends_at > v.starts_at)
      if (clash) {
        kept.push({ visit: v, why: t('the colleague is busy then', 'el compañero está ocupado a esa hora') })
        continue
      }
      const { data: changed, error: moveError } = await supabase.from('appointments').update({ practitioner_id: substitute.value }).eq('id', v.id).eq('practitioner_id', who.value).eq('status', 'booked').select('id')
      if ((changed ?? []).length) {
        moved.push(v)
        busySlots.push({ starts_at: v.starts_at, ends_at: v.ends_at })
      } else kept.push({ visit: v, why: moveError ? refused : t('it changed meanwhile', 'cambió mientras tanto') })
    }
  } else {
    for (const v of chosen.value) {
      const { data: changed, error: cancelError } = await supabase.from('appointments').update({ status: 'cancelled' }).eq('id', v.id).neq('status', 'cancelled').select('id')
      if ((changed ?? []).length) {
        cancelled.push(v)
        if (v.patient_id) fire('appointment.cancelled', { patientId: v.patient_id, appointmentId: v.id })
        // Does nothing when no session was drawn on it.
        const { error: returnError } = await supabase.rpc('return_visit_bono_session', { p_appointment_id: v.id })
        if (returnError) bonoNotReturned.push(v)
      } else kept.push({ visit: v, why: cancelError ? refused : t('it was already cancelled', 'ya estaba cancelada') })
    }
  }

  // A number to ring for each cancelled visit, as the patient record's Call takes it.
  const phones = new Map<string, string>()
  const ids = [...new Set(cancelled.map((v) => v.patient_id).filter(Boolean) as string[])]
  if (ids.length) {
    const { data: nums } = await supabase.from('patient_contact_numbers').select('patient_id, number, country_code').in('patient_id', ids).order('created_at')
    for (const n of (nums as { patient_id: string; number: string; country_code: string }[] | null) ?? []) if (!phones.has(n.patient_id)) phones.set(n.patient_id, formatPhoneDisplay(n.number, n.country_code))
  }
  result.value = { moved, cancelled, kept, bonoNotReturned, phones }
  busy.value = false
  emit('done')
}
</script>

<template>
  <UiModal :title="t('Unplanned absence', 'Ausencia imprevista')" :busy="busy" cy="absence" @close="emit('close')">
    <template v-if="!result">
      <p class="text-[13px] text-ink-muted">{{ t('Their calendar is blocked for those days, and their visits are moved to a colleague or cancelled, all at once.', 'Se bloquea su agenda esos días, y sus citas pasan a un compañero o se cancelan, todas a la vez.') }}</p>
      <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <UiField :label="t('Who is away', 'Quién falta')" class="sm:col-span-2">
          <UiSelect v-model="who" :disabled="busy" data-autofocus data-cy="absence-who">
            <option value="" disabled>{{ t('Choose…', 'Elige…') }}</option>
            <option v-for="p in practitioners" :key="p.id" :value="p.id">{{ p.full_name }}</option>
          </UiSelect>
        </UiField>
        <UiField :label="t('From', 'Desde')"><UiInput v-model="from" type="date" :disabled="busy" data-cy="absence-from" /></UiField>
        <UiField :label="t('To', 'Hasta')"><UiInput v-model="to" type="date" :min="from" :disabled="busy" data-cy="absence-to" /></UiField>
      </div>

      <UiSkeleton v-if="loadingVisits" class="mt-4 h-24 rounded-ctl" />
      <div v-else-if="loadFailed" class="mt-4 flex flex-col items-start gap-3" data-cy="absence-load-failed">
        <p role="alert" class="text-[13.5px] text-danger-text">{{ practitioners.length ? t('Their visits could not be read.', 'No se han podido leer sus citas.') : t('The team could not be read.', 'No se ha podido leer el equipo.') }}</p>
        <UiBtn data-cy="absence-retry" @click="retry">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </div>
      <template v-else-if="visits">
        <p v-if="!visits.length" class="mt-4 text-[13px] text-ink-muted" data-cy="absence-none">{{ t('No booked visits in those days. Their calendar can still be blocked from "Block time".', 'No tiene citas reservadas esos días. Su agenda se puede bloquear igualmente desde «Bloquear horario».') }}</p>
        <template v-else>
          <p class="mt-5 text-[14px] text-ink-900">{{ visits.length === 1 ? t('1 visit', '1 cita') : t(`${visits.length} visits`, `${visits.length} citas`) }}</p>
          <ul class="mt-1.5 max-h-56 divide-y divide-line-divider overflow-y-auto rounded-ctl border border-line-row">
            <li v-for="v in visits" :key="v.id" class="flex items-center gap-2.5 px-3 py-2 text-[13px]" data-cy="absence-visit">
              <input type="checkbox" class="h-4 w-4 shrink-0 accent-brand" :checked="picked.has(v.id)" :disabled="busy" :aria-label="name(v)" @change="toggle(v.id, ($event.target as HTMLInputElement).checked)" />
              <span class="w-36 shrink-0 text-ink-muted">{{ when(v.starts_at) }}</span>
              <span class="min-w-0 flex-1 truncate text-ink-900">{{ name(v) }}<span class="text-ink-muted"> · {{ v.appointment_types?.name ?? '' }}</span></span>
            </li>
          </ul>

          <fieldset class="mt-5 flex flex-col gap-2" :disabled="busy">
            <legend class="mb-1 text-[14px] text-ink-900">{{ t('What to do with them', 'Qué hacer con ellas') }}</legend>
            <label class="flex items-center gap-2 text-[13.5px] text-ink-700"><input v-model="action" type="radio" value="move" class="accent-brand" data-cy="absence-action-move" />{{ t('Move to a colleague, where they are free', 'Pasarlas a un compañero, donde esté libre') }}</label>
            <UiSelect v-if="action === 'move'" v-model="substitute" class="ml-6" :aria-label="t('Colleague', 'Compañero')" data-cy="absence-substitute">
              <option value="" disabled>{{ t('Choose a colleague…', 'Elige compañero…') }}</option>
              <option v-for="p in colleagues" :key="p.id" :value="p.id">{{ p.full_name }}</option>
            </UiSelect>
            <label class="flex items-center gap-2 text-[13.5px] text-ink-700"><input v-model="action" type="radio" value="cancel" class="accent-brand" data-cy="absence-action-cancel" />{{ t('Cancel them and let the patients know', 'Cancelarlas y avisar a los pacientes') }}</label>
            <p v-if="action === 'cancel'" class="ml-6 text-[12.5px]" :class="notifiesOnCancel ? 'text-ink-muted' : 'text-warning-text'" data-cy="absence-notice">
              {{ notifiesOnCancel === null
                ? t('We could not check whether an automation tells them: you will get their numbers to call them.', 'No se ha podido comprobar si alguna automatización les avisa: tendrás sus teléfonos para llamarles.')
                : notifiesOnCancel
                  ? t('Your "appointment cancelled" automations tell them, as when a visit is cancelled from the calendar. No fee is charged.', 'Tus automatizaciones de «cita cancelada» les avisan, como al cancelar desde la agenda. No se cobra nada.')
                  : t('No automation tells patients about a cancellation: you will get their numbers to call them.', 'Ninguna automatización avisa al paciente de una cancelación: tendrás sus teléfonos para llamarles.') }}
            </p>
          </fieldset>
        </template>
      </template>

      <p v-if="error" role="alert" class="mt-3 text-[13px] text-danger-text" data-cy="absence-error">{{ error }}</p>
    </template>

    <div v-else class="flex flex-col gap-3" data-cy="absence-result">
      <p class="text-[13.5px] text-ink-900">
        {{ t('Calendar blocked.', 'Agenda bloqueada.') }}
        <span v-if="result.moved.length" data-cy="absence-moved">{{ t(`${result.moved.length} moved.`, `${result.moved.length} movidas.`) }}</span>
        <span v-if="result.cancelled.length" data-cy="absence-cancelled">{{ t(`${result.cancelled.length} cancelled.`, `${result.cancelled.length} canceladas.`) }}</span>
      </p>
      <div v-if="result.kept.length" class="rounded-ctl bg-warning-bg px-3 py-2 text-[12.5px] text-warning-text" data-cy="absence-kept">
        <p>{{ t('Left as they were — sort these by hand:', 'Se quedaron como estaban — resuélvelas a mano:') }}</p>
        <p v-for="k in result.kept" :key="k.visit.id">{{ when(k.visit.starts_at) }} · {{ name(k.visit) }} ({{ k.why }})</p>
      </div>
      <div v-if="result.bonoNotReturned.length" class="rounded-ctl bg-warning-bg px-3 py-2 text-[12.5px] text-warning-text" data-cy="absence-bono-failed">
        <p>{{ t('Cancelled, but their bono session did not go back. Return it from their Money tab:', 'Canceladas, pero su sesión no ha vuelto al bono. Devuélvela desde su pestaña Dinero:') }}</p>
        <p v-for="v in result.bonoNotReturned" :key="v.id">{{ when(v.starts_at) }} · {{ name(v) }}</p>
      </div>
      <div v-if="result.cancelled.length" class="text-[13px] text-ink-700">
        <p class="text-ink-900">{{ t('Cancelled visits', 'Citas canceladas') }}</p>
        <p v-for="v in result.cancelled" :key="v.id">{{ when(v.starts_at) }} · {{ name(v) }}<span v-if="v.patient_id && result.phones.get(v.patient_id)" class="text-ink-muted"> · {{ result.phones.get(v.patient_id) }}</span></p>
      </div>
    </div>

    <template #footer>
      <UiBtn v-if="result" variant="primary" @click="emit('close')">{{ t('Done', 'Hecho') }}</UiBtn>
      <template v-else>
        <UiBtn variant="secondary" :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn variant="primary" :loading="busy" :disabled="!chosen.length || (action === 'move' && !substitute)" data-cy="absence-apply" @click="apply">
          {{ busy ? t('Working…', 'Aplicando…') : action === 'move' ? t(`Block and move ${chosen.length}`, `Bloquear y mover ${chosen.length}`) : t(`Block and cancel ${chosen.length}`, `Bloquear y cancelar ${chosen.length}`) }}
        </UiBtn>
      </template>
    </template>
  </UiModal>
</template>
