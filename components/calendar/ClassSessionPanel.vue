<script setup lang="ts">

// One class on the Calendar (class_sessions): who has a place, and their
// attendance in one tap. Design: ClassesCalendar on the QuiroFlow canvas.
//
// Each place is an ordinary appointment, so everything here is what the
// calendar does to a visit -- "Vino" completes it (and fires
// appointment.completed), "No vino" marks it a no-show (appointment.no_show),
// adding someone books one (appointment.booked, and the usual confirmation).
// Charging, a bono session and undoing a visit are the visit's own panel,
// opened from the person's name: a class place is billed like a visit.
const props = defineProps<{ sessionId: string; readOnly?: boolean }>()
const emit = defineEmits<{ close: []; changed: []; openAppointment: [id: string] }>()
const t = useT()

const supabase = useSupabaseClient()
const teamDir = useTeamDirectory()
const store = useAccountStore()
const { fire } = useAutomations()
const { showToast } = useToast()

interface Session {
  id: string
  starts_at: string
  ends_at: string
  capacity: number
  cancelled_at: string | null
  clinic_id: string
  practitioner_id: string
  room_id: string | null
  appointment_type_id: string
  appointment_types: { name: string } | null
  team_members: { full_name: string } | null
  calendar_resources: { name: string } | null
}
interface Place { id: string; status: string; patient_id: string; patients: { first_name: string; last_name: string | null } | null }
interface Bono { patient_id: string; package_name: string; sessions_used: number; sessions_total: number }
interface Waiting { id: string; status: string; patient_id: string; offer_expires_at: string | null; notes: string | null; patients: { first_name: string; last_name: string | null } | null }

const session = ref<Session | null>(null)
const places = ref<Place[]>([])
const bonos = ref<Map<string, Bono>>(new Map())
// Its waitlist (20261015165454_class_waitlist.sql): joined here or online
// once it is full, and offered a place when one is cancelled.
const waiting = ref<Waiting[]>([])
const busy = ref(false)
const error = ref('')
// Not read is not "nobody has a place", nor "full".
const loadFailed = ref(false)

async function load() {
  loadFailed.value = false
  const [{ data: s, error: sessionError }, { data: ps, error: placesError }, { data: ws, error: waitingError }] = await Promise.all([
    supabase.from('class_sessions').select('id, starts_at, ends_at, capacity, cancelled_at, clinic_id, practitioner_id, room_id, appointment_type_id, appointment_types(name), team_members!class_sessions_practitioner_id_fkey(full_name), calendar_resources(name)').eq('id', props.sessionId).maybeSingle(),
    supabase.from('appointments').select('id, status, patient_id, patients(first_name, last_name)').eq('class_session_id', props.sessionId).is('deleted_at', null).neq('status', 'cancelled').order('created_at'),
    supabase.from('waitlist_entries').select('id, status, patient_id, offer_expires_at, notes, patients(first_name, last_name)').eq('class_session_id', props.sessionId).in('status', ['waiting', 'offered']).order('created_at'),
  ])
  if (sessionError || placesError || waitingError) {
    loadFailed.value = true
    return
  }
  waiting.value = (ws as unknown as Waiting[] | null) ?? []
  session.value = (s as unknown as Session | null) ?? null
  places.value = (ps as unknown as Place[] | null) ?? []
  const ids = places.value.map((p) => p.patient_id)
  if (ids.length) {
    const { data: bs } = await supabase.from('package_purchases').select('patient_id, package_name, sessions_used, sessions_total').in('patient_id', ids).eq('is_closed', false).order('purchased_at', { ascending: false })
    const map = new Map<string, Bono>()
    for (const b of (bs as Bono[] | null) ?? []) if (b.sessions_used < b.sessions_total && !map.has(b.patient_id)) map.set(b.patient_id, b)
    bonos.value = map
  }
}
onMounted(load)
watch(() => props.sessionId, load)

const name = (p: Place) => fullNameOf(p.patients)
const when = computed(() => {
  const s = session.value
  if (!s) return ''
  const start = new Date(s.starts_at)
  const end = new Date(s.ends_at)
  const hm = (d: Date) => d.toLocaleTimeString(regionalLocale(t('en-GB', 'es-ES')), { ...clockHourOptions(), minute: '2-digit' })
  return `${start.toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'long', day: 'numeric', month: 'short' })} · ${hm(start)}–${hm(end)}`
})
const placesLeft = computed(() => Math.max(0, (session.value?.capacity ?? 0) - places.value.length))
const isPast = computed(() => !!session.value && new Date(session.value.starts_at).getTime() <= Date.now())
const pending = computed(() => places.value.filter((p) => p.status === 'booked'))

/** false when it was not saved; `error` says why. */
async function setStatus(p: Place, status: 'completed' | 'no_show'): Promise<boolean> {
  busy.value = true
  error.value = ''
  const { data: changed, error: e } = await supabase.from('appointments').update({ status }).eq('id', p.id).select('id')
  busy.value = false
  if (e || !changed?.length) {
    error.value = e?.message ?? t('That could not be saved: you may not be allowed to change this visit.', 'No se ha guardado: puede que no tengas permiso para cambiar esta cita.')
    return false
  }
  fire(status === 'completed' ? 'appointment.completed' : 'appointment.no_show', { patientId: p.patient_id, appointmentId: p.id })
  p.status = status
  emit('changed')
  return true
}
async function allOthersCame() {
  // Stops at the first that is not saved: the next one would clear its error.
  for (const p of [...pending.value]) if (!(await setStatus(p, 'completed'))) return
}

// ---- adding someone
const query = ref('')
const { results } = usePatientSearch<{ id: string; first_name: string; last_name: string | null }>(query)
async function add(patientId: string) {
  const s = session.value
  if (!s) return
  if (placesLeft.value === 0) return addToWaitlist(patientId)
  busy.value = true
  error.value = ''
  // The trigger gives the place the session's time, practitioner and room,
  // and refuses it when the class is full.
  const { data, error: e } = await supabase
    .from('appointments')
    .insert({ account_id: store.accountId!, clinic_id: s.clinic_id, patient_id: patientId, appointment_type_id: s.appointment_type_id, practitioner_id: s.practitioner_id, room_id: s.room_id, starts_at: s.starts_at, ends_at: s.ends_at, status: 'booked', source: 'staff', class_session_id: s.id })
    .select('id')
    .single()
  busy.value = false
  if (e || !data) {
    error.value = e?.code === '23505' ? t('They already have a place in this session.', 'Ya tiene plaza en esta sesión.') : (e?.message ?? '')
    return
  }
  fire('appointment.booked', { patientId, appointmentId: data.id })
  useStaffFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId: data.id } }).catch(() => {})
  query.value = ''
  results.value = []
  await load()
  emit('changed')
}

// ---- the waitlist
const waitingName = (w: Waiting) => fullNameOf(w.patients)
async function addToWaitlist(patientId: string) {
  const s = session.value
  if (!s) return
  busy.value = true
  error.value = ''
  const { error: e } = await supabase.from('waitlist_entries').insert({ account_id: store.accountId!, clinic_id: s.clinic_id, patient_id: patientId, appointment_type_id: s.appointment_type_id, practitioner_id: s.practitioner_id, status: 'waiting', source: 'staff', class_session_id: s.id, created_by: store.teamMember?.id ?? null })
  busy.value = false
  if (e) {
    error.value = e.code === '23505' ? t('They are already waiting for this session.', 'Ya está en la lista de espera de esta sesión.') : e.message
    return
  }
  query.value = ''
  results.value = []
  await load()
}
// The desk spoke to them: the place is theirs now, no link to claim.
async function givePlace(w: Waiting) {
  const s = session.value
  if (!s) return
  busy.value = true
  error.value = ''
  const { data, error: e } = await supabase
    .from('appointments')
    .insert({ account_id: store.accountId!, clinic_id: s.clinic_id, patient_id: w.patient_id, appointment_type_id: s.appointment_type_id, practitioner_id: s.practitioner_id, room_id: s.room_id, starts_at: s.starts_at, ends_at: s.ends_at, status: 'booked', source: 'waitlist', class_session_id: s.id })
    .select('id')
    .single()
  if (e || !data) {
    busy.value = false
    error.value = e?.message ?? ''
    return
  }
  const { error: queueError } = await supabase.from('waitlist_entries').update({ status: 'booked', booked_appointment_id: data.id, claim_token: null }).eq('id', w.id)
  busy.value = false
  fire('appointment.booked', { patientId: w.patient_id, appointmentId: data.id })
  useStaffFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId: data.id } }).catch(() => {})
  await load()
  if (queueError) error.value = t(`They have the place, but are still on the waitlist: ${queueError.message}`, `Ya tiene la plaza, pero sigue en la lista de espera: ${queueError.message}`)
  emit('changed')
}
async function removeWaiting(w: Waiting) {
  const { error: e } = await supabase.from('waitlist_entries').update({ status: 'cancelled', claim_token: null }).eq('id', w.id)
  if (e) error.value = e.message
  await load()
}
const offeredUntil = (w: Waiting) => (w.offer_expires_at ? new Date(w.offer_expires_at).toLocaleTimeString(regionalLocale(t('en-GB', 'es-ES')), { ...clockHourOptions(), minute: '2-digit' }) : '')

// ---- editing it: day and time, room, who gives it, places
// The places follow the session in the database (class_sessions_move_places,
// which also logs each one as rescheduled); telling the patients is here, as
// the calendar does when it moves a visit.
const editing = ref(false)
const editPeople = ref<{ id: string; full_name: string }[]>([])
const editRooms = ref<{ id: string; name: string }[]>([])
const edit = reactive({ date: '', time: '', practitionerId: '', roomId: '', capacity: 0, notify: true })
const pad = (n: number) => String(n).padStart(2, '0')
async function startEdit() {
  const s = session.value
  if (!s) return
  const start = new Date(s.starts_at)
  Object.assign(edit, {
    date: `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`,
    time: `${pad(start.getHours())}:${pad(start.getMinutes())}`,
    practitionerId: s.practitioner_id,
    roomId: s.room_id ?? '',
    capacity: s.capacity,
    notify: true,
  })
  editing.value = true
  const [{ data: people }, { data: rooms }] = await Promise.all([
    teamDir.read('practitioners'),
    supabase.from('calendar_resources').select('id, name').eq('clinic_id', s.clinic_id).order('name'),
  ])
  editPeople.value = people ?? []
  editRooms.value = rooms ?? []
}
async function saveEdit() {
  const s = session.value
  if (!s) return
  const start = new Date(`${edit.date}T${edit.time}`)
  if (Number.isNaN(start.getTime())) return
  if (start.getTime() <= Date.now()) {
    error.value = t('That time has passed.', 'Esa hora ya ha pasado.')
    return
  }
  const length = new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()
  const moved = start.getTime() !== new Date(s.starts_at).getTime()
  busy.value = true
  error.value = ''
  const { error: e } = await supabase
    .from('class_sessions')
    .update({ starts_at: start.toISOString(), ends_at: new Date(start.getTime() + length).toISOString(), practitioner_id: edit.practitionerId, room_id: edit.roomId || null, capacity: Number(edit.capacity) })
    .eq('id', s.id)
  busy.value = false
  if (e) {
    error.value = e.code === '23505' ? t('That session is already on at that time.', 'Esa sesión ya está puesta a esa hora.') : e.message
    return
  }
  if (moved && edit.notify) {
    for (const p of places.value.filter((x) => x.status === 'booked')) fire('appointment.rescheduled', { patientId: p.patient_id, appointmentId: p.id })
  }
  editing.value = false
  await load()
  emit('changed')
}

// ---- cancelling the whole class
const confirmCancel = ref(false)
async function cancelClass() {
  const s = session.value
  if (!s) return
  busy.value = true
  error.value = ''
  const bonoNotReturned: string[] = []
  for (const p of places.value.filter((x) => x.status === 'booked')) {
    // Only one that is not cancelled yet, so trying again after a failure half
    // way does not tell the first ones twice.
    const { data: changed, error: e } = await supabase.from('appointments').update({ status: 'cancelled' }).eq('id', p.id).neq('status', 'cancelled').select('id')
    if (e) return stopCancelling(e.message)
    if (!changed?.length) continue
    fire('appointment.cancelled', { patientId: p.patient_id, appointmentId: p.id })
    // A session already drawn on the place goes back to its bono; it does
    // nothing when there is none.
    const { error: returnError } = await supabase.rpc('return_visit_bono_session', { p_appointment_id: p.id })
    if (returnError) bonoNotReturned.push(name(p))
  }
  if (bonoNotReturned.length) {
    showToast(
      t(`Cancelled, but the bono session did not go back for ${bonoNotReturned.join(', ')}. Return it from their Money tab.`, `Canceladas, pero la sesión no ha vuelto al bono de ${bonoNotReturned.join(', ')}. Devuélvela desde su pestaña Dinero.`),
      'error',
      15000,
    )
  }
  // A place taken while this was open, or one this person may not change: the
  // class is not over while somebody still has a visit in it.
  const { count: left, error: leftError } = await supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('class_session_id', s.id).eq('status', 'booked').is('deleted_at', null)
  if (leftError) return stopCancelling(leftError.message)
  if (left) return stopCancelling(t(`${left} places are still booked, so the session is not cancelled yet. Try again.`, `Quedan ${left} plazas reservadas, así que la sesión aún no está cancelada. Vuelve a intentarlo.`))
  const { error: e } = await supabase.from('class_sessions').update({ cancelled_at: new Date().toISOString() }).eq('id', s.id)
  if (e) return stopCancelling(e.message)
  busy.value = false
  emit('changed')
  emit('close')
}
/** Part of it may be done: read again what is left, and say what stopped it. */
async function stopCancelling(why: string) {
  await load()
  busy.value = false
  error.value = why
  emit('changed')
}

const toggle = 'h-[30px] rounded-ctl border px-2.5 text-[12px] font-normal disabled:opacity-50'
</script>

<template>
  <!-- A window in the middle, as a visit opens (CheckoutDialog), not a side
       panel: the calendar has no side panels any more. -->
  <UiModal :title="session?.appointment_types?.name ?? t('Group session', 'Sesión en grupo')" :busy="busy" cy="class-panel" @close="emit('close')">
    <div v-if="loadFailed && !session" class="flex flex-col items-start gap-3" data-cy="class-load-failed">
      <p role="alert" class="text-[13.5px] text-danger-text">{{ t('This session could not be read.', 'No se ha podido leer esta sesión.') }}</p>
      <UiBtn @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
    </div>
    <div v-else-if="!session" class="flex flex-col gap-3">
      <UiSkeleton class="h-10 rounded-ctl" />
      <UiSkeleton class="h-24 rounded-ctl" />
    </div>
    <div v-else class="flex flex-col gap-3">
      <div class="text-[13px] text-ink-muted">
        <p class="first-letter:uppercase">{{ when }}</p>
        <p>{{ session.team_members?.full_name }}<template v-if="session.calendar_resources"> · {{ session.calendar_resources.name }}</template></p>
      </div>
      <p v-if="loadFailed" role="alert" class="flex flex-wrap items-center gap-2 text-[13px] text-danger-text" data-cy="class-reload-failed">
        {{ t('What is below may be out of date: it could not be read again.', 'Lo de abajo puede no estar al día: no se ha podido volver a leer.') }}
        <UiBtn variant="link" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </p>

      <p v-if="session.cancelled_at" class="rounded-ctl bg-danger-bg px-3 py-2 text-[13px] text-danger-text">{{ t('This session was cancelled.', 'Esta sesión se canceló.') }}</p>
      <div class="flex flex-wrap gap-2">
        <span class="text-[13.5px] text-ink-900" data-cy="class-places">
          {{ t(`${places.length} of ${session.capacity} places`, `${places.length} de ${session.capacity} plazas`) }}
        </span>
        <span v-if="placesLeft === 0" class="text-[13.5px] text-warning-text">{{ t('Full', 'Completa') }}</span>
      </div>

      <p v-if="error" role="alert" class="text-[12.5px] text-danger-text">{{ error }}</p>

      <UiBtn v-if="!readOnly && !session.cancelled_at && !isPast && !editing" size="sm" class="self-start" data-cy="class-edit" @click="startEdit">{{ t('Edit session', 'Editar sesión') }}</UiBtn>
      <form v-if="editing" class="grid grid-cols-2 gap-3 border-y border-line-divider py-4" data-cy="class-edit-form" @submit.prevent="saveEdit">
        <UiField :label="t('Day', 'Día')"><UiInput v-model="edit.date" type="date" required data-cy="class-edit-date" /></UiField>
        <UiField :label="t('Time', 'Hora')"><UiInput v-model="edit.time" type="time" required data-cy="class-edit-time" /></UiField>
        <UiField :label="t('Given by', 'La da')">
          <UiSelect v-model="edit.practitionerId" data-cy="class-edit-practitioner">
            <option v-for="p in editPeople" :key="p.id" :value="p.id">{{ p.full_name }}</option>
          </UiSelect>
        </UiField>
        <UiField :label="t('Room', 'Sala')">
          <UiSelect v-model="edit.roomId" data-cy="class-edit-room">
            <option value="">{{ t('None', 'Ninguna') }}</option>
            <option v-for="r in editRooms" :key="r.id" :value="r.id">{{ r.name }}</option>
          </UiSelect>
        </UiField>
        <UiField :label="t('Places', 'Plazas')"><UiInput v-model.number="edit.capacity" type="number" min="1" max="200" required data-cy="class-edit-capacity" /></UiField>
        <label v-if="places.length" class="col-span-2 flex items-center gap-2 text-[13px] text-ink-700"><input v-model="edit.notify" type="checkbox" class="accent-brand" data-cy="class-edit-notify" />{{ t('Tell the patients if the time changes', 'Avisar a los pacientes si cambia la hora') }}</label>
        <div class="col-span-2 flex justify-end gap-2">
          <UiBtn size="sm" @click="editing = false">{{ t('Cancel', 'Cancelar') }}</UiBtn>
          <UiBtn size="sm" variant="primary" type="submit" :loading="busy" data-cy="class-edit-save">{{ t('Save', 'Guardar') }}</UiBtn>
        </div>
      </form>

      <div>
        <p v-if="!places.length" class="py-2 text-[13px] text-ink-muted">{{ t('Nobody has a place yet.', 'Todavía no hay nadie apuntado.') }}</p>
        <div v-for="p in places" :key="p.id" class="flex items-center gap-2.5 border-b border-line-divider py-2" data-cy="class-place" :data-name="name(p)" :data-status="p.status">
          <button type="button" class="min-w-0 flex-1 truncate text-left text-[13.5px] text-ink-900 hover:underline" data-cy="class-place-open" @click="emit('openAppointment', p.id)">
            {{ name(p) }}
            <span class="text-[12px] text-ink-muted">
              <template v-if="bonos.get(p.patient_id)"> · {{ t('bono', 'bono') }} {{ bonos.get(p.patient_id)!.sessions_used }}/{{ bonos.get(p.patient_id)!.sessions_total }}</template>
            </span>
          </button>
          <template v-if="!readOnly && !session.cancelled_at">
            <button
              type="button"
              :class="[toggle, p.status === 'completed' ? 'border-success-border bg-success-bg text-success-text' : 'border-line-control bg-surface text-ink-500']"
              :aria-pressed="p.status === 'completed'"
              :disabled="busy || p.status !== 'booked'"
              data-cy="class-came"
              @click="setStatus(p, 'completed')"
            >{{ t('Came', 'Vino') }}</button>
            <button
              type="button"
              :class="[toggle, p.status === 'no_show' ? 'border-danger-border bg-danger-bg text-danger-text' : 'border-line-control bg-surface text-ink-500']"
              :aria-pressed="p.status === 'no_show'"
              :disabled="busy || p.status !== 'booked'"
              data-cy="class-missed"
              @click="setStatus(p, 'no_show')"
            >{{ t("Didn't come", 'No vino') }}</button>
          </template>
        </div>
      </div>

      <template v-if="!readOnly && !session.cancelled_at">
        <UiBtn v-if="isPast && pending.length" variant="primary" :disabled="busy" data-cy="class-all-came" @click="allOthersCame">
          {{ places.length === pending.length ? t('Everyone came', 'Vinieron todos') : t('Everyone else came', 'Todos los demás vinieron') }}
        </UiBtn>

        <div class="flex flex-col gap-1.5 border-t border-line-divider pt-3">
          <label class="text-[14px] text-ink-900" for="class-add">{{ placesLeft > 0 ? t('Add to the session', 'Añadir a la sesión') : t('Add to the waitlist', 'Añadir a la lista de espera') }}</label>
          <UiInput id="class-add" v-model="query" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" :placeholder="t('Search patient', 'Buscar paciente')" data-cy="class-add-search" />
          <button v-for="r in results" :key="r.id" type="button" class="rounded-ctl px-2.5 py-1.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle" :disabled="busy" data-cy="class-add-result" @click="add(r.id)">
            <span class="pii">{{ r.first_name }} {{ r.last_name ?? '' }}</span>
          </button>
        </div>

        <div v-if="waiting.length" class="flex flex-col border-t border-line-divider pt-3" data-cy="class-waitlist">
          <p class="text-[12.5px] font-normal text-ink-700">{{ t('Waitlist', 'Lista de espera') }} · {{ waiting.length }}</p>
          <p class="text-[12px] text-ink-muted">{{ t('When a place is cancelled it is offered to them in this order, with a link to take it.', 'Si se cancela una plaza, se les ofrece por este orden, con un enlace para quedársela.') }}</p>
          <div v-for="(w, i) in waiting" :key="w.id" class="flex items-center gap-2 border-b border-line-divider py-2 text-[13px]" data-cy="class-waiting" :data-name="waitingName(w)" :data-status="w.status">
            <span class="w-5 text-ink-muted">{{ i + 1 }}.</span>
            <span class="min-w-0 flex-1 truncate text-ink-900">{{ waitingName(w) }}
              <span v-if="w.status === 'offered'" class="text-[12px] text-warning-text"> · {{ t('offered until', 'ofrecida hasta las') }} {{ offeredUntil(w) }}</span>
            </span>
            <UiBtn v-if="placesLeft > 0" size="sm" :disabled="busy" data-cy="class-waiting-give" @click="givePlace(w)">{{ t('Give the place', 'Dar la plaza') }}</UiBtn>
            <UiBtn size="sm" variant="ghost" data-cy="class-waiting-remove" @click="removeWaiting(w)">{{ t('Remove', 'Quitar') }}</UiBtn>
          </div>
        </div>

        <p class="text-[12px] text-ink-muted">{{ t('Tap a name to charge the visit, draw it from a bono or undo it.', 'Toca un nombre para cobrar la visita, descontarla de un bono o deshacerla.') }}</p>

        <div class="mt-auto border-t border-line-divider pt-3">
          <UiBtn v-if="!confirmCancel" variant="ghost" size="sm" data-cy="class-cancel" @click="confirmCancel = true">{{ t('Cancel this session', 'Cancelar esta sesión') }}</UiBtn>
          <div v-else class="flex flex-col gap-2">
            <p class="text-[12.5px] text-ink-700">{{ t('Every place is cancelled, and the clinic\'s cancellation automations tell each patient.', 'Se cancelan todas las plazas, y las automatizaciones de cancelación de la clínica avisan a cada paciente.') }}</p>
            <div class="flex gap-2">
              <UiBtn size="sm" @click="confirmCancel = false">{{ t('Keep it', 'Mantenerla') }}</UiBtn>
              <UiBtn size="sm" variant="primary" :disabled="busy" data-cy="class-cancel-confirm" @click="cancelClass">{{ t('Cancel the session', 'Cancelar la sesión') }}</UiBtn>
            </div>
          </div>
        </div>
      </template>
    </div>
  </UiModal>
</template>
