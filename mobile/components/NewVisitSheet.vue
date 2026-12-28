<script setup lang="ts">
// "+ Nueva cita" on the agenda, or a free slot held down: who it is for,
// then the booking itself. The second half is BookVisitSheet -- the same free
// times, clash check, insert, automation and confirmation as "Book the next
// visit" on a patient's record -- opened on the chosen day with the held time
// preselected. A patient who is not on file yet is created on the way
// (NewPatientSheet), as the web's calendar does.
const props = defineProps<{
  /** YYYY-MM-DD, in the clinic's time zone. */
  date: string
  /** The exact start held down on the timeline, when there was one. */
  preferredStart?: string | null
  /** The column it was held in, on iPad. */
  practitionerId?: string | null
  /** The room column it was held in, and its name (the agenda's room columns). */
  roomId?: string | null
  roomName?: string | null
  /** Offer "Block time" instead: the agenda's own block button has no room
   *  on a phone's header (design E1), so it lives here. */
  canBlock?: boolean
  /** The clinic it is for, when it is not the one the app is working in. */
  clinicId?: string | null
  /** The type it is for, when what opened it says so. */
  typeId?: string | null
}>()
const emit = defineEmits<{ booked: [{ appointmentId: string; startsAt: string; endsAt: string }]; block: []; close: [] }>()

const supabase = useSupabaseClient()
const t = useT()
const { context } = usePractitionerContext()

interface Found {
  id: string
  first_name: string
  last_name: string | null
  patient_contact_numbers: { country_code: string; number: string }[] | null
}

const step = ref<'search' | 'new' | 'book'>('search')
const term = ref('')
const chosen = ref<{ id: string; name: string } | null>(null)
const input = ref<HTMLInputElement | null>(null)
onMounted(() => nextTick(() => input.value?.focus()))

// The Patients tab's search: name, phone, email or DNI. It used to read the
// name alone, so a phone number found nobody here.
const COLUMNS = 'id, first_name, last_name, patient_contact_numbers(country_code, number)'
const { results, searching } = usePatientSearch<Found>(term, {
  select: COLUMNS,
  activeOnly: true,
  anyField: true,
})

// Before anything is typed: whoever came last, the ones most often booked
// again from here. The sheet used to open on an empty box, which read as a
// search that did not work.
const RECENT_SHOWN = 8
const recent = ref<Found[]>([])
async function loadRecent(clinicId: string) {
  const { data } = await supabase
    .from('appointments')
    .select(`patient_id, patients!inner(${COLUMNS}, status)`)
    .eq('clinic_id', clinicId)
    .in('status', ['booked', 'completed'])
    .is('deleted_at', null)
    .eq('patients.status', 'active')
    .lte('starts_at', new Date().toISOString())
    .order('starts_at', { ascending: false })
    .limit(40)
  const seen = new Set<string>()
  recent.value = ((data ?? []) as unknown as { patient_id: string; patients: Found | null }[])
    .filter((a) => a.patients && !seen.has(a.patient_id) && seen.add(a.patient_id))
    .slice(0, RECENT_SHOWN)
    .map((a) => a.patients as Found)
}
watch(() => context.value?.clinicId, (id) => { if (id) void loadRecent(id) }, { immediate: true })

const showRecent = computed(() => !term.value.trim() && recent.value.length > 0)
const shown = computed(() => (term.value.trim() ? results.value : recent.value))

const phoneOf = (p: Found) => {
  const n = p.patient_contact_numbers?.[0]
  return n ? formatPhoneDisplay(n.number, n.country_code) : ''
}

function pick(p: Found) {
  chosen.value = { id: p.id, name: fullNameOf(p) }
  step.value = 'book'
}
function created(p: { id: string; firstName: string; lastName: string | null }) {
  chosen.value = { id: p.id, name: `${p.firstName} ${p.lastName ?? ''}`.trim() }
  step.value = 'book'
}

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const dayLabel = computed(() => shortDayLabel(new Date(`${props.date}T12:00:00Z`), locale.value, 'UTC'))
</script>

<template>
  <BookVisitSheet
    v-if="step === 'book' && chosen"
    :patient-id="chosen.id"
    :practitioner-id="practitionerId"
    :suggested-date="date"
    :preferred-start="preferredStart"
    :room-id="roomId ?? null"
    :room-name="roomName ?? null"
    :clinic-id="clinicId"
    :type-id="typeId"
    :title="t(`New visit · ${chosen.name}`, `Nueva cita · ${chosen.name}`)"
    @booked="(b) => emit('booked', b)"
    @close="emit('close')"
  />
  <NewPatientSheet v-else-if="step === 'new'" :initial-name="term" :practitioner-id="practitionerId" @created="created" @close="step = 'search'" />

  <AppSheet v-else :width="520" cy="new-visit-sheet" class="h-[78%] md:h-[70%]" :label="t('New visit', 'Nueva cita')" @close="emit('close')">
    <div class="flex items-center gap-2">
      <p class="min-w-0 flex-1 text-[17px] font-semibold text-ink-900">
        {{ t('New visit', 'Nueva cita') }} · <span class="capitalize">{{ dayLabel }}</span><template v-if="preferredStart">, {{ clockLabel(clinicTimeLabel(new Date(preferredStart), context?.timeZone)) }}</template>
      </p>
      <button v-if="canBlock" type="button" class="flex h-11 shrink-0 items-center gap-1.5 rounded-ctl px-1 text-[13px] font-normal text-ink-600" data-cy="new-visit-block" @click="emit('block')">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></svg>
        {{ t('Block time', 'Bloquear') }}
      </button>
    </div>
    <input
      ref="input"
      v-model="term"
      type="search"
      name="search"
      data-1p-ignore
      data-lpignore="true"
      autocomplete="off"
      autocapitalize="words"
      :aria-label="t('Name, phone, email or ID', 'Nombre, teléfono, correo o DNI')"
      :placeholder="t('Name, phone, email or ID', 'Nombre, teléfono, correo o DNI')"
      class="h-11 shrink-0 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-tint"
      data-cy="new-visit-search"
    />

    <div class="min-h-0 flex-1 overflow-y-auto rounded-card border border-line" :class="term.trim() || shown.length ? '' : 'border-transparent'">
      <p v-if="showRecent" class="px-3 pb-1 pt-3 text-[13px] text-ink-muted" data-cy="new-visit-recent">{{ t('Recent visits', 'Visitas recientes') }}</p>
      <button
        v-for="p in shown"
        :key="p.id"
        type="button"
        class="flex w-full items-center gap-3 border-b border-line-row px-3 py-2.5 text-left active:bg-surface-subtle"
        data-cy="new-visit-result"
        @click="pick(p)"
      >
        <span class="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-brand-tint text-[11px] font-normal text-brand-text">{{ nameInitials(p) }}</span>
        <span class="min-w-0">
          <span class="block truncate text-[14px] font-normal text-ink-900">{{ fullNameOf(p) }}</span>
          <span v-if="phoneOf(p)" class="block text-[12px] text-ink-muted">{{ phoneOf(p) }}</span>
        </span>
      </button>
      <p v-if="term.trim() && !searching && !results.length" class="px-3 py-3 text-[13px] text-ink-muted">{{ t('No patients found.', 'No se encontraron pacientes.') }}</p>
      <button
        v-if="term.trim()"
        type="button"
        class="flex w-full items-center gap-3 px-3 py-2.5 text-left active:bg-surface-subtle"
        data-cy="new-visit-new-patient"
        @click="step = 'new'"
      >
        <span class="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-chip-bg text-ink-muted">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </span>
        <span class="text-[14px] text-ink-900">{{ t('New patient', 'Paciente nuevo') }}: «{{ term.trim() }}»</span>
      </button>
    </div>

    <AppButton variant="quiet" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</AppButton>
  </AppSheet>
</template>
