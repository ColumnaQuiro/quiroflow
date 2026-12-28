<script setup lang="ts">
// The patient's full administrative record -- fourteen fields, plus the
// communication preferences that govern what the app is allowed to send.
//
// It used to be the second thing on Overview, which meant the default tab of
// every patient open led with an address and a referral source. Those are
// answers to "who is this on paper", asked when someone is correcting a
// typo or chasing an insurer -- not when a practitioner is about to see a
// patient in four minutes. So the record moved into a dialog behind one
// button, and Overview kept the six fields worth glancing at.
//
// Nothing about the form itself changed: same fields, same validation, same
// save, same referral-campaign side effect. It is lifted, not rewritten.
import { formatMoney } from '~/utils/money'
import { ADULT_AGE, patientAge } from '~/utils/patientAge'
import type { Tables } from '~/types/database.types'
import { checkSpanishTaxId } from '~/utils/spanishTaxId'
import { clampReminderDays, DEFAULT_REMINDER_DAYS, PATIENT_REMINDER_HOUR_OPTIONS, REMINDER_SEND_HOUR } from '~/utils/appointmentReminderDue'

const props = defineProps<{ patient: Tables<'patients'> }>()
const emit = defineEmits<{ updated: []; close: [] }>()

const supabase = useSupabaseClient()
const teamDir = useTeamDirectory()
const store = useAccountStore()
const t = useT()
const { formatLongDate } = useDates()

const { showToast } = useToast()
const { can } = usePermission()

interface TeamMemberOption { id: string; full_name: string }
interface TutorOption { id: string; first_name: string; last_name: string | null }
const teamMembers = ref<TeamMemberOption[]>([])
const referralSources = ref<Tables<'referral_sources'>[]>([])
const tutorSearch = ref('')
const selectedTutor = ref<TutorOption | null>(null)
// Whether the person editing changed the tutor or the referrer. Save writes
// those two columns only when they did: the lookups that fill selectedTutor
// and selectedReferredBy go through the caller's own patient scope, so for a
// practitioner who sees only their own patients a tutor who is not one of
// them never resolves -- and writing "no tutor" back from that unlinked a
// minor from the person their messages go to. The same for a save made
// before the lookup had answered.
const tutorChanged = ref(false)
const referredByChanged = ref(false)

// "Referred by" a specific patient -- same self-search pattern as tutor,
// shown when the source is the account's fixed patient option
// (referral_sources.is_patient_referral), whatever the clinic calls it, or an
// older value whose name means it (utils/referralSource.ts).
type ReferrerOption = TutorOption
const referredBySearch = ref('')
const selectedReferredBy = ref<ReferrerOption | null>(null)
const referredPatients = ref<TutorOption[]>([])

async function loadReferredPatients() {
  const { data } = await supabase.from('patients').select('id, first_name, last_name').eq('referred_by_patient_id', props.patient.id)
  referredPatients.value = data ?? []
}

onMounted(async () => {
  const [{ data: members }, { data: sources }, { data: reminderSettings }] = await Promise.all([
    teamDir.read(),
    // Only the active options, in the order Settings › Origen puts them in.
    // A patient on an inactive one keeps it: the select below offers their
    // current value even when it is not in this list.
    supabase.from('referral_sources').select('*').eq('status', 'active').order('sort_order', { ascending: true, nullsFirst: false }).order('name'),
    supabase.from('accounts').select('appointment_reminder_enabled, appointment_reminder_days_before, appointment_reminder_channels, appointment_confirmation_channels').eq('id', store.accountId!).maybeSingle(),
  ])
  teamMembers.value = members ?? []
  referralSources.value = sources ?? []
  clinicReminderDays.value = clampReminderDays(reminderSettings?.appointment_reminder_days_before)
  clinicRemindersOn.value = reminderSettings?.appointment_reminder_enabled ?? true
  if (reminderSettings) {
    clinicChannels.value = { reminder: reminderSettings.appointment_reminder_channels ?? [], confirmation: reminderSettings.appointment_confirmation_channels ?? [] }
  }
  if (props.patient.tutor_patient_id) {
    const { data } = await supabase.from('patients').select('id, first_name, last_name').eq('id', props.patient.tutor_patient_id).maybeSingle()
    // Only if they have not already changed it: a Remove (or another pick)
    // made while this lookup was on its way must not be undone by it.
    if (data && !tutorChanged.value) selectedTutor.value = data
  }
  if (props.patient.referred_by_patient_id) {
    const { data } = await supabase.from('patients').select('id, first_name, last_name').eq('id', props.patient.referred_by_patient_id).maybeSingle()
    if (data && !referredByChanged.value) selectedReferredBy.value = data
  }
  await loadReferredPatients()
})
watch(() => props.patient.id, loadReferredPatients)

const { results: tutorResults } = usePatientSearch<TutorOption>(tutorSearch, { exclude: () => [props.patient.id] })
function pickTutor(t: TutorOption) {
  selectedTutor.value = t
  tutorChanged.value = true
  tutorSearch.value = ''
  tutorResults.value = []
}
function tutorName(t: TutorOption) {
  return fullNameOf(t)
}
function removeTutor() {
  selectedTutor.value = null
  tutorChanged.value = true
}
// Linked, but not to anyone this person can open (or not loaded yet): shown
// as a link they can still remove, rather than as an empty search box that
// reads "no tutor".
const tutorUnresolved = computed(() => !tutorChanged.value && !selectedTutor.value && !!props.patient.tutor_patient_id)

const { results: referredByResults } = usePatientSearch<ReferrerOption>(referredBySearch, { exclude: () => [props.patient.id] })
function pickReferredBy(p: ReferrerOption) {
  selectedReferredBy.value = p
  referredByChanged.value = true
  referredBySearch.value = ''
  referredByResults.value = []
}
function removeReferredBy() {
  selectedReferredBy.value = null
  referredByChanged.value = true
}
const referredByUnresolved = computed(() => !referredByChanged.value && !selectedReferredBy.value && !!props.patient.referred_by_patient_id)

function teamMemberName(id: string | null) {
  return teamMembers.value.find((m) => m.id === id)?.full_name ?? t('None', 'Ninguno')
}
function clinicName(id: string | null) {
  return store.clinics.find((c) => c.id === id)?.name ?? t('None', 'Ninguna')
}
function languageLabel(code: string) {
  return LANGUAGES.find((l) => l.code === code)?.label ?? code
}
// A stored 'sms' is a text message in the US and WhatsApp everywhere else,
// which is what it has always been sent there (utils/channels.ts).
const usChannels = store.region === 'us'
const channelOptions = usChannels ? CHANNEL_OPTIONS_WITH_SMS : CHANNEL_OPTIONS
function channelLabel(value: string) {
  const option = channelOptions.find((c) => c.value === patientMessageChannel(value, usChannels))!
  return t(option.en, option.es)
}

// What the clinic sends each message by (Settings > Messages). The patient's
// channel picks one of these; one the clinic does not use is said, so
// "Email" is not chosen in the belief that it will be sent.
const clinicChannels = ref<{ reminder: string[]; confirmation: string[] } | null>(null)
function unusedChannelNote(chosen: string, message: 'reminder' | 'confirmation') {
  const clinic: string[] | undefined = clinicChannels.value?.[message].filter((c) => c === 'whatsapp' || c === 'email' || (usChannels && c === 'sms'))
  if (!clinic?.length || chosen === 'none' || clinic.includes(chosen)) return ''
  const by = channelLabel(clinic[0])
  if (chosen === 'sms') return t(`The clinic does not send by text message (Settings > Messages): it goes by ${by}.`, `La clínica no envía por SMS (Ajustes > Mensajes): le llegará por ${by}.`)
  return chosen === 'email'
    ? t(`The clinic does not send by email (Settings > Messages): it goes by ${by}.`, `La clínica no envía por email (Ajustes > Mensajes): le llegará por ${by}.`)
    : t(`The clinic does not send by WhatsApp (Settings > Messages): it goes by ${by}.`, `La clínica no envía por WhatsApp (Ajustes > Mensajes): le llegará por ${by}.`)
}

// When this patient's appointment reminder goes out. Null follows the
// clinic's Settings > Messages; a number overrides it for this patient only
// (utils/appointmentReminderDue.ts). Some patients want the day before, some
// two hours before, and the front desk was phoning the second kind by hand.
// The clinic's own is in days, at 10:00 that day; the patient's in hours.
const clinicReminderDays = ref(DEFAULT_REMINDER_DAYS)
const clinicRemindersOn = ref(true)
function hoursLabel(hours: number) {
  if (hours % 24 === 0) {
    const days = hours / 24
    return days === 1 ? t('1 day before', '1 día antes') : t(`${days} days before`, `${days} días antes`)
  }
  return t(`${hours} hours before`, `${hours} horas antes`)
}
function clinicDaysLabel(days: number) {
  const at = clockLabel(`${String(REMINDER_SEND_HOUR).padStart(2, '0')}:00`)
  return days === 1 ? t(`the day before at ${at}`, `el día antes a las ${at}`) : t(`${days} days before at ${at}`, `${days} días antes a las ${at}`)
}
function reminderTimingLabel(hours: number | null) {
  return hours === null ? t(`Clinic default (${clinicDaysLabel(clinicReminderDays.value)})`, `Por defecto de la clínica (${clinicDaysLabel(clinicReminderDays.value)})`) : hoursLabel(hours)
}
// The stored value is offered even when it is not one of the presets: a
// number set through the API must not be rewritten by opening the form.
const reminderHourChoices = computed(() => {
  const stored = props.patient.appointment_reminder_hours_before
  const all = new Set<number>(PATIENT_REMINDER_HOUR_OPTIONS)
  if (stored !== null) all.add(stored)
  return [...all].sort((a, b) => a - b)
})

// -- Details edit form -------------------------------------------------
// Someone who may only look gets the read view. They used to get the form as
// well: the database changes nothing for them and says so with no error, so
// Save answered "Patient saved".
const canEdit = computed(() => can('patients_edit'))
const editing = ref(can('patients_edit'))
const saving = ref(false)
const error = ref('')

const firstName = ref(props.patient.first_name)
const lastName = ref(props.patient.last_name ?? '')
const preferredName = ref(props.patient.preferred_name ?? '')
const dateOfBirth = ref(props.patient.date_of_birth ?? '')
// Worked out as the date is typed, so nobody does the sum in their head, and
// so the "under age" box can be suggested when the two disagree.
const typedAge = computed(() => patientAge(dateOfBirth.value))
const birthDateCheck = computed(() => birthDateToCheck(dateOfBirth.value))
const ageText = (age: number) => t(`${age} years old`, `${age} años`)
const email = ref(props.patient.email ?? '')
const address = ref(props.patient.address ?? '')
const postalCode = ref(props.patient.postal_code ?? '')
const city = ref(props.patient.city ?? '')
const country = ref(props.patient.country ?? '')
const nationalId = ref(props.patient.national_id ?? '')
const clinicId = ref(props.patient.clinic_id ?? '')
const tagsInput = ref(props.patient.tags.join(', '))
const occupation = ref(props.patient.occupation ?? '')
const emergencyContact = ref(props.patient.emergency_contact ?? '')
const referralSource = ref(props.patient.referral_source ?? '')
const preferredLanguage = ref(props.patient.preferred_language)
const defaultPractitionerId = ref(props.patient.default_practitioner_id ?? '')
const invoiceEmailEnabled = ref(props.patient.invoice_email_enabled)
const reminderChannel = ref<string>(patientMessageChannel(props.patient.reminder_channel, usChannels))
const confirmationChannel = ref<string>(patientMessageChannel(props.patient.confirmation_channel, usChannels))
const reminderHours = ref<number | null>(props.patient.appointment_reminder_hours_before)
const marketingChannels = ref<string[]>([...props.patient.marketing_channels])
const status = ref(props.patient.status)
const isMinor = ref(props.patient.is_minor)
// Facturas in the tutor's name (fill_factura_recipient, 20261021173018).
const billToTutor = ref(props.patient.bill_to_tutor)
const doNotContact = ref(props.patient.do_not_contact)
// US clinics: whether the patient has agreed to appointment texts
// (patients.sms_consent_at, 20261217205801). Ticked here it is recorded as
// given at the desk, today; unticked, it is withdrawn. Agreement given on the
// booking page or a form keeps its own date and source until then.
const offersSms = computed(() => store.region === 'us')
const { preference: langPreference } = useLang()
const smsConsent = ref(!!props.patient.sms_consent_at)
function smsConsentChange(): { sms_consent_at?: string | null; sms_consent_source?: string | null } {
  if (!offersSms.value) return {}
  if (smsConsent.value && !props.patient.sms_consent_at) return { sms_consent_at: new Date().toISOString(), sms_consent_source: 'desk' }
  if (!smsConsent.value && props.patient.sms_consent_at) return { sms_consent_at: null, sms_consent_source: null }
  return {}
}
const SMS_CONSENT_SOURCES: Record<string, [string, string]> = {
  booking: ['online booking', 'reserva online'],
  form: ['patient form', 'formulario'],
  desk: ['front desk', 'recepción'],
}
// They answered STOP: nothing is texted to that number, whatever the tick
// says, until they text START themselves (sms_opt_outs).
const smsStoppedAt = ref<string | null>(null)
async function loadSmsStop() {
  if (!offersSms.value) return
  const id = props.patient.id
  const { data: numbers } = await supabase.from('patient_contact_numbers').select('number, country_code').eq('patient_id', id)
  const digits = (numbers ?? []).map((n) => toE164Loose(n.number, n.country_code)).filter((x): x is string => !!x)
  const { data } = digits.length ? await supabase.from('sms_opt_outs').select('opted_out_at').eq('account_id', store.accountId!).in('phone_number', digits).order('opted_out_at').limit(1) : { data: null }
  if (props.patient.id === id) smsStoppedAt.value = data?.[0]?.opted_out_at ?? null
}
watch(() => props.patient.id, loadSmsStop, { immediate: true })
const smsDay = (iso: string) => new Date(iso).toLocaleDateString(uiLocaleTag(langPreference.value), { day: 'numeric', month: 'short', year: 'numeric' })
function smsConsentLabel(p: Tables<'patients'>): string {
  if (smsStoppedAt.value) return t(`Replied STOP on ${smsDay(smsStoppedAt.value)}`, `Respondió STOP el ${smsDay(smsStoppedAt.value)}`)
  if (!p.sms_consent_at) return t('Not agreed', 'No aceptado')
  const when = smsDay(p.sms_consent_at)
  const source = SMS_CONSENT_SOURCES[p.sms_consent_source ?? '']
  return [t('Agreed', 'Aceptado'), when, source ? `· ${t(source[0], source[1])}` : ''].filter(Boolean).join(' ')
}

// Closing with unsaved edits asks first (as AddPatientModal): the scrim does
// nothing once the form is dirty, and Escape, the X and Cancel ask. Compared
// against what the form held when editing began, not against the prop, so a
// refresh of the patient underneath (a phone number added in the card above)
// does not read as an edit. Phone numbers and the clinic's own fields save
// themselves and are not part of this.
const formState = () =>
  JSON.stringify([
    firstName.value, lastName.value, preferredName.value, dateOfBirth.value, email.value, address.value, postalCode.value, city.value, country.value,
    nationalId.value, clinicId.value, tagsInput.value, occupation.value, emergencyContact.value, referralSource.value,
    preferredLanguage.value, defaultPractitionerId.value, invoiceEmailEnabled.value, reminderChannel.value, confirmationChannel.value,
    reminderHours.value, marketingChannels.value, status.value, isMinor.value, billToTutor.value, doNotContact.value, smsConsent.value,
    tutorChanged.value, referredByChanged.value,
  ])
const pristine = ref(formState())
const dirty = computed(() => editing.value && formState() !== pristine.value)
// What the person was doing when asked: closing the dialog, or Cancel, which
// only drops the form back to the read view.
const discardAsk = ref<'close' | 'view' | null>(null)
function leave(how: 'close' | 'view') {
  discardAsk.value = null
  if (how === 'view') editing.value = false
  else emit('close')
}
function requestClose(how: 'close' | 'view') {
  if (dirty.value) discardAsk.value = how
  else leave(how)
}

async function startEditing() {
  firstName.value = props.patient.first_name
  lastName.value = props.patient.last_name ?? ''
  preferredName.value = props.patient.preferred_name ?? ''
  dateOfBirth.value = props.patient.date_of_birth ?? ''
  email.value = props.patient.email ?? ''
  address.value = props.patient.address ?? ''
  postalCode.value = props.patient.postal_code ?? ''
  city.value = props.patient.city ?? ''
  country.value = props.patient.country ?? ''
  nationalId.value = props.patient.national_id ?? ''
  clinicId.value = props.patient.clinic_id ?? ''
  tagsInput.value = props.patient.tags.join(', ')
  occupation.value = props.patient.occupation ?? ''
  emergencyContact.value = props.patient.emergency_contact ?? ''
  referralSource.value = props.patient.referral_source ?? ''
  preferredLanguage.value = props.patient.preferred_language
  defaultPractitionerId.value = props.patient.default_practitioner_id ?? ''
  invoiceEmailEnabled.value = props.patient.invoice_email_enabled
  reminderChannel.value = patientMessageChannel(props.patient.reminder_channel, usChannels)
  confirmationChannel.value = patientMessageChannel(props.patient.confirmation_channel, usChannels)
  smsConsent.value = !!props.patient.sms_consent_at
  reminderHours.value = props.patient.appointment_reminder_hours_before
  marketingChannels.value = [...props.patient.marketing_channels]
  status.value = props.patient.status
  isMinor.value = props.patient.is_minor
  billToTutor.value = props.patient.bill_to_tutor
  doNotContact.value = props.patient.do_not_contact
  selectedTutor.value = null
  tutorChanged.value = false
  referredByChanged.value = false
  pristine.value = formState()
  if (props.patient.tutor_patient_id) {
    const { data } = await supabase.from('patients').select('id, first_name, last_name').eq('id', props.patient.tutor_patient_id).maybeSingle()
    // Only if they have not already changed it: a Remove (or another pick)
    // made while this lookup was on its way must not be undone by it.
    if (data && !tutorChanged.value) selectedTutor.value = data
  }
  selectedReferredBy.value = null
  if (props.patient.referred_by_patient_id) {
    const { data } = await supabase.from('patients').select('id, first_name, last_name').eq('id', props.patient.referred_by_patient_id).maybeSingle()
    if (data && !referredByChanged.value) selectedReferredBy.value = data
  }
  editing.value = true
}

// The DNI/NIE is what a full factura sends to the AEAT as the recipient's
// NIF, so it is checked here, where it is typed, rather than discovered there.
// A wrong check letter is refused: it is always a typo, and the AEAT refuses
// the record it lands on. Anything that is not a Spanish identifier at all --
// a passport, a foreign ID card -- is allowed and flagged: the form has no ID
// type to declare it foreign, and the record is still the right place for it.
// Such a patient's full facturas go to the AEAT without a recipient NIF.
const nationalIdCheck = computed(() => checkSpanishTaxId(nationalId.value))
const nationalIdUnchanged = computed(() => (nationalId.value || '').trim() === (props.patient.national_id ?? '').trim())
const nationalIdMessage = computed(() => {
  const c = nationalIdCheck.value
  if (c.kind === 'invalid') {
    return t(
      `This ${c.type} is not valid: the check letter does not match. Check it against the document.`,
      `Este ${c.type} no es válido: la letra de control no coincide. Revísalo con el documento.`,
    )
  }
  if (c.kind === 'other') {
    return t(
      'Not a Spanish DNI/NIE/NIF. It is kept, but full facturas will go to Hacienda without a recipient NIF.',
      'No es un DNI/NIE/NIF español. Se guarda, pero las facturas completas irán a Hacienda sin NIF del destinatario.',
    )
  }
  return ''
})

const { fire } = useAutomations()

async function save() {
  if (saving.value) return
  error.value = ''
  if (!firstName.value.trim()) {
    error.value = t('Enter the first name.', 'Escribe el nombre.')
    return
  }
  saving.value = true
  const tags = tagsInput.value
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)

  // patients_tags_remove, said before the save rather than after the
  // database refuses the whole form over one tag.
  if (!can('patients_tags_remove')) {
    const kept = new Set(tags.map((x) => x.toLocaleLowerCase('es')))
    const lost = props.patient.tags.filter((x) => !kept.has(x.trim().toLocaleLowerCase('es')))
    if (lost.length > 0) {
      error.value = t(
        `Your role cannot remove tags: ${lost.join(', ')}. Put them back to save.`,
        `Tu rol no puede quitar etiquetas: ${lost.join(', ')}. Vuelve a ponerlas para guardar.`,
      )
      saving.value = false
      return
    }
  }

  // Refused only when it was typed now: a stored ID that fails the check is
  // flagged, not allowed to block saving an unrelated field.
  if (nationalIdCheck.value.kind === 'invalid' && !nationalIdUnchanged.value) {
    error.value = nationalIdMessage.value
    saving.value = false
    return
  }
  // Stored in the form the AEAT reads: "12.345.678-z" becomes 12345678Z.
  const nationalIdToSave =
    nationalIdCheck.value.kind === 'valid' ? nationalIdCheck.value.normalized : nationalId.value.trim() || null

  // Unchecking "under age", or moving the referral source off a referral one
  // ("Patient", "Referral"...: utils/referralSource.ts), is
  // a change the person made, and clears the link as it always has. Inside
  // those, the link is written only if they picked or removed someone.
  const links: { tutor_patient_id?: string | null; referred_by_patient_id?: string | null } = {}
  if (!isMinor.value) links.tutor_patient_id = null
  else if (tutorChanged.value) links.tutor_patient_id = selectedTutor.value?.id ?? null
  if (!isPatientReferral(referralSource.value, referralSources.value)) links.referred_by_patient_id = null
  else if (referredByChanged.value) links.referred_by_patient_id = selectedReferredBy.value?.id ?? null
  const newReferredById = links.referred_by_patient_id === undefined ? props.patient.referred_by_patient_id : links.referred_by_patient_id

  const { data: updated, error: updateError } = await supabase
    .from('patients')
    .update({
      first_name: firstName.value,
      last_name: lastName.value || null,
      preferred_name: preferredName.value.trim() || null,
      date_of_birth: dateOfBirth.value || null,
      email: email.value || null,
      address: address.value || null,
      postal_code: postalCode.value || null,
      city: city.value || null,
      country: country.value || null,
      national_id: nationalIdToSave,
      clinic_id: clinicId.value || null,
      tags,
      occupation: occupation.value || null,
      emergency_contact: emergencyContact.value || null,
      referral_source: referralSource.value || null,
      preferred_language: preferredLanguage.value,
      default_practitioner_id: defaultPractitionerId.value || null,
      invoice_email_enabled: invoiceEmailEnabled.value,
      reminder_channel: reminderChannel.value,
      confirmation_channel: confirmationChannel.value,
      appointment_reminder_hours_before: reminderHours.value,
      marketing_channels: marketingChannels.value,
      status: status.value,
      is_minor: isMinor.value,
      bill_to_tutor: isMinor.value && billToTutor.value,
      do_not_contact: doNotContact.value,
      ...smsConsentChange(),
      ...links,
    })
    .eq('id', props.patient.id)
    .select('id')

  saving.value = false
  // No error and no row: the database did not let this person change them.
  if (updateError || !updated?.length) {
    error.value = `${t('The changes were not saved.', 'No se han guardado los cambios.')}${updateError ? ` (${updateError.message})` : ''}`
    showToast(error.value, 'error')
    return
  }
  showToast(t('Patient saved', 'Paciente guardado'))
  // Fires for the REFERRER, not this patient -- only on the transition into
  // a newly-linked referrer, so re-saving the form without touching this
  // field (or clearing it) never re-fires the thank-you campaign.
  if (newReferredById && newReferredById !== props.patient.referred_by_patient_id) {
    fire('patient.referred', { patientId: newReferredById })
  }
  emit('updated')
  emit('close')
}

const labelClass = 'block text-[12px] font-normal text-ink-muted'

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
const formId = useId()
</script>

<template>
  <UiModal :title="t('Patient details', 'Datos del paciente')" size="xl" align="top" :keep-on-backdrop="dirty" :busy="saving" cy="patient-details" @close="requestClose('close')">
    <template v-if="!editing && canEdit" #header-actions>
      <UiIconBtn icon="pencil" :label="t('Edit', 'Editar')" @click="startEditing" />
    </template>

    <div class="space-y-4">
    <div>
      <!-- Phone numbers are a separate one-to-many table (patient_contact_numbers),
           not a scalar field on `patients` -- it manages its own add/remove and
           saves immediately (no Save button), but the add/remove controls are only
           shown while editing, matching every other field on this card. -->
      <div class="border-b border-line-divider pb-4">
        <PatientsContactNumbersEditor :patient-id="patient.id" :editable="editing" />
      </div>

      <dl v-if="!editing" class="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Date of birth', 'Fecha de nacimiento') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700" data-cy="patient-dob">
            <template v-if="patient.date_of_birth">
              {{ formatLongDate(patient.date_of_birth) }}<template v-if="patientAge(patient.date_of_birth) !== null"> · {{ ageText(patientAge(patient.date_of_birth)!) }}</template>
            </template>
            <template v-else>{{ t('Not recorded', 'Sin registrar') }}</template>
          </dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Preferred name', 'Nombre preferido') }}</dt>
          <dd class="mt-0.5 truncate text-[13.5px] text-ink-700" data-cy="patient-preferred-name">{{ patient.preferred_name ?? t('Not recorded', 'Sin registrar') }}</dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Email', 'Correo electrónico') }}</dt>
          <dd class="mt-0.5 truncate text-[13.5px] text-ink-700">{{ patient.email ?? t('Not recorded', 'Sin registrar') }}</dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Address', 'Dirección') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700">
            <p class="truncate">{{ patient.address ?? t('Not recorded', 'Sin registrar') }}</p>
            <p v-if="patient.city || patient.postal_code || patient.country" class="truncate text-ink-muted">
              {{ [patient.postal_code, patient.city].filter(Boolean).join(' ') }}{{ patient.country ? (patient.city || patient.postal_code ? ', ' : '') + patient.country : '' }}
            </p>
          </dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('National ID', 'DNI/NIE') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700">{{ patient.national_id ?? t('Not recorded', 'Sin registrar') }}</dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Occupation', 'Profesión') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700">{{ patient.occupation ?? t('Not recorded', 'Sin registrar') }}</dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Emergency contact', 'Contacto de emergencia') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700">{{ patient.emergency_contact ?? t('Not recorded', 'Sin registrar') }}</dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Referral source', 'Fuente de referencia') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700">
            {{ patient.referral_source ?? t('Not recorded', 'Sin registrar') }}
            <template v-if="isPatientReferral(patient.referral_source, referralSources)">
              &middot;
              <NuxtLink v-if="patient.referred_by_patient_id" :to="`/patients/${patient.referred_by_patient_id}`" class="text-brand-text hover:underline">
                {{ selectedReferredBy ? tutorName(selectedReferredBy) : t('View patient', 'Ver paciente') }}
              </NuxtLink>
              <span v-else class="text-danger-text">{{ t('No patient linked', 'Ningún paciente vinculado') }}</span>
            </template>
          </dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Preferred language', 'Idioma preferido') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700">{{ languageLabel(patient.preferred_language) }}</dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Default practitioner', 'Profesional predeterminado') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700">{{ teamMemberName(patient.default_practitioner_id) }}</dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Clinic', 'Clínica') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700">{{ clinicName(patient.clinic_id) }}</dd>
        </div>
        <div class="col-span-2">
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Tags', 'Etiquetas') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700">
            <span v-if="patient.tags.length === 0">{{ t('None', 'Ninguna') }}</span>
            <span v-for="tag in patient.tags" :key="tag" class="mr-1 inline-block rounded-pill bg-chip-bg px-2 py-0.5 text-[11px] font-normal text-chip-text">
              {{ tag }}
            </span>
          </dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Status', 'Estado') }}</dt>
          <dd class="mt-0.5"><UiPill :tone="patient.status === 'active' ? 'success' : 'neutral'">{{ patientStatusLabel(patient.status, patient.gender, t) }}</UiPill></dd>
        </div>
        <div v-if="patient.is_minor">
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Tutor', 'Tutor') }}</dt>
          <dd class="mt-0.5 text-[13.5px] text-ink-700">
            <NuxtLink v-if="patient.tutor_patient_id" :to="`/patients/${patient.tutor_patient_id}`" class="text-brand-text hover:underline">
              {{ selectedTutor ? tutorName(selectedTutor) : t('View tutor', 'Ver tutor') }}
            </NuxtLink>
            <span v-else class="text-danger-text">{{ t('No tutor linked', 'Ningún tutor vinculado') }}</span>
            <span v-if="patient.tutor_patient_id && patient.bill_to_tutor" class="block text-[12px] text-ink-muted" data-cy="patient-bills-tutor">{{ t('Facturas in their name', 'Facturas a su nombre') }}</span>
          </dd>
        </div>
        <div v-if="referredPatients.length > 0">
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Referred patients', 'Pacientes referidos') }}</dt>
          <dd class="mt-0.5 flex flex-wrap gap-x-2 text-[13.5px] text-ink-700">
            <NuxtLink v-for="r in referredPatients" :key="r.id" :to="`/patients/${r.id}`" class="text-brand-text hover:underline">{{ tutorName(r) }}</NuxtLink>
          </dd>
        </div>
        <div>
          <dt class="text-[11.5px] text-ink-muted2">{{ t('Communication flags', 'Alertas de comunicación') }}</dt>
          <dd class="mt-0.5 flex flex-wrap gap-1">
            <UiPill v-if="patient.is_minor" tone="brand">{{ patient.tutor_patient_id ? t('Under age: messages go to the tutor', 'Menor de edad: los mensajes van al tutor') : t('Under age: no tutor to message', 'Menor de edad: sin tutor al que escribir') }}</UiPill>
            <UiPill v-if="patient.do_not_contact" tone="danger">{{ t('Do not contact', 'No contactar') }}</UiPill>
            <span v-if="!patient.is_minor && !patient.do_not_contact" class="text-[13.5px] text-ink-700">{{ t('None', 'Ninguna') }}</span>
          </dd>
        </div>
      </dl>

      <form v-else :id="formId" novalidate class="mt-4 space-y-4" @submit.prevent="save">
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label :for="`${fieldId}-firstName`" :class="labelClass">{{ t('First name', 'Nombre') }}</label>
            <UiInput :id="`${fieldId}-firstName`" v-model="firstName" type="text" required data-autofocus class="mt-1 w-full" />
          </div>
          <div>
            <label :for="`${fieldId}-lastName`" :class="labelClass">{{ t('Last name', 'Apellidos') }}</label>
            <UiInput :id="`${fieldId}-lastName`" v-model="lastName" type="text" class="mt-1 w-full" />
          </div>
          <div>
            <label :for="`${fieldId}-preferredName`" :class="labelClass">{{ t('Preferred name', 'Nombre preferido') }}</label>
            <UiInput :id="`${fieldId}-preferredName`" v-model="preferredName" type="text" class="mt-1 w-full" :placeholder="t('What they like to be called', 'Cómo le gusta que le llamen')" data-cy="patient-preferred-name-input" />
          </div>
          <div>
            <label :for="`${fieldId}-dateOfBirth`" :class="labelClass">{{ t('Date of birth', 'Fecha de nacimiento') }}</label>
            <UiInput :id="`${fieldId}-dateOfBirth`" v-model="dateOfBirth" type="date" class="mt-1 w-full" />
            <p v-if="birthDateCheck" class="mt-1 text-[12px] text-warning-text" data-cy="patient-birth-date-check">{{ birthDateCheck === 'future' ? t('This date is after today. Is the year right?', 'Esta fecha es posterior a hoy. ¿Es correcto el año?') : t('Less than a year old. Is the year right?', 'Tiene menos de un año. ¿Es correcto el año?') }}</p>
            <p v-else-if="typedAge !== null" class="mt-1 text-[12px] text-ink-muted2" data-cy="patient-age">{{ ageText(typedAge) }}</p>
          </div>
          <div>
            <label :for="`${fieldId}-email`" :class="labelClass">{{ t('Email', 'Correo electrónico') }}</label>
            <UiInput :id="`${fieldId}-email`" v-model="email" type="email" class="mt-1 w-full" />
          </div>
          <div>
            <label :for="`${fieldId}-address`" :class="labelClass">{{ t('Street address', 'Dirección') }}</label>
            <UiInput :id="`${fieldId}-address`" v-model="address" type="text" class="mt-1 w-full" />
          </div>
          <div>
            <label :for="`${fieldId}-postalCode`" :class="labelClass">{{ t('Postal code', 'Código postal') }}</label>
            <UiInput :id="`${fieldId}-postalCode`" v-model="postalCode" type="text" class="mt-1 w-full" />
          </div>
          <div>
            <label :for="`${fieldId}-city`" :class="labelClass">{{ t('City', 'Ciudad') }}</label>
            <UiInput :id="`${fieldId}-city`" v-model="city" type="text" class="mt-1 w-full" />
          </div>
          <div>
            <label :for="`${fieldId}-country`" :class="labelClass">{{ t('Country', 'País') }}</label>
            <UiInput :id="`${fieldId}-country`" v-model="country" type="text" class="mt-1 w-full" />
          </div>
          <div>
            <label :for="`${fieldId}-nationalId`" :class="labelClass">{{ t('National ID', 'DNI/NIE') }}</label>
            <UiInput :id="`${fieldId}-nationalId`" v-model="nationalId" type="text" data-cy="patient-national-id" class="mt-1 w-full" />
            <p v-if="nationalIdMessage" data-cy="patient-national-id-warning" class="mt-1 text-[12px]" :class="nationalIdCheck.kind === 'invalid' ? 'text-danger-text' : 'text-warning-text'">
              {{ nationalIdMessage }}
            </p>
          </div>
          <div>
            <label :for="`${fieldId}-occupation`" :class="labelClass">{{ t('Occupation', 'Profesión') }}</label>
            <UiInput :id="`${fieldId}-occupation`" v-model="occupation" type="text" class="mt-1 w-full" />
          </div>
          <div>
            <label :for="`${fieldId}-emergencyContact`" :class="labelClass">{{ t('Emergency contact', 'Contacto de emergencia') }}</label>
            <UiInput :id="`${fieldId}-emergencyContact`" v-model="emergencyContact" type="text" class="mt-1 w-full" />
          </div>
          <div>
            <label :for="`${fieldId}-referralSource`" :class="labelClass">{{ t('Referral source', 'Fuente de referencia') }}</label>
            <UiSelect :id="`${fieldId}-referralSource`" v-model="referralSource" class="mt-1 w-full" data-cy="referral-source-select">
              <option value="">{{ t('Not set', 'Sin especificar') }}</option>
              <option v-for="s in referralSources" :key="s.id" :value="s.name">{{ s.name }}</option>
              <!-- Preserves legacy freeform data that doesn't match a configured source. -->
              <option v-if="referralSource && !referralSources.some((s) => s.name === referralSource)" :value="referralSource">{{ referralSource }}</option>
            </UiSelect>
            <div v-if="isPatientReferral(referralSource, referralSources)" class="mt-2" data-cy="referred-by-picker">
              <label :class="labelClass">{{ t('Referred by (existing patient)', 'Referido por (paciente existente)') }}</label>
              <div v-if="selectedReferredBy || referredByUnresolved" class="mt-1 flex items-center gap-2">
                <span class="text-[13px] text-ink-700">{{ selectedReferredBy ? tutorName(selectedReferredBy) : t('Linked patient', 'Paciente vinculado') }}</span>
                <UiBtn variant="link" tone="danger" size="sm" data-cy="referred-by-remove" @click="removeReferredBy">{{ t('Remove', 'Quitar') }}</UiBtn>
              </div>
              <div v-else class="relative mt-1">
                <UiInput data-cy="referred-by-search" v-model="referredBySearch" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" :placeholder="t('Search patient by name…', 'Buscar paciente por nombre…')" class="mt-1 w-full" />
                <ul v-if="referredByResults.length > 0" class="absolute z-10 mt-1 w-full rounded-ctl border border-line bg-surface py-1 shadow-popover">
                  <li v-for="p in referredByResults" :key="p.id">
                    <button type="button" class="block w-full px-3 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="pickReferredBy(p)">
                      {{ tutorName(p) }}
                    </button>
                  </li>
                </ul>
              </div>
            </div>
          </div>
          <div>
            <label :for="`${fieldId}-preferredLanguage`" :class="labelClass">{{ t('Preferred language', 'Idioma preferido') }}</label>
            <UiSelect :id="`${fieldId}-preferredLanguage`" v-model="preferredLanguage" class="mt-1 w-full">
              <option v-for="l in LANGUAGES" :key="l.code" :value="l.code">{{ l.label }}</option>
            </UiSelect>
          </div>
          <div>
            <label :for="`${fieldId}-defaultPractitionerId`" :class="labelClass">{{ t('Default practitioner', 'Profesional predeterminado') }}</label>
            <UiSelect :id="`${fieldId}-defaultPractitionerId`" v-model="defaultPractitionerId" class="mt-1 w-full">
              <option value="">{{ t('None', 'Ninguno') }}</option>
              <option v-for="m in teamMembers" :key="m.id" :value="m.id">{{ m.full_name }}</option>
            </UiSelect>
          </div>
          <div>
            <label :for="`${fieldId}-clinicId`" :class="labelClass">{{ t('Clinic', 'Clínica') }}</label>
            <UiSelect :id="`${fieldId}-clinicId`" v-model="clinicId" class="mt-1 w-full">
              <option value="">{{ t('No primary clinic', 'Sin clínica principal') }}</option>
              <option v-for="clinic in store.clinics" :key="clinic.id" :value="clinic.id">{{ clinic.name }}</option>
            </UiSelect>
          </div>
          <div class="sm:col-span-3">
            <label :for="`${fieldId}-tagsInput`" :class="labelClass">{{ t('Tags', 'Etiquetas') }}</label>
            <UiInput :id="`${fieldId}-tagsInput`" v-model="tagsInput" type="text" :placeholder="t('comma, separated, tags', 'etiquetas, separadas, por, comas')" class="mt-1 w-full" />
          </div>
          <div>
            <label :for="`${fieldId}-status`" :class="labelClass">{{ t('Status', 'Estado') }}</label>
            <UiSelect :id="`${fieldId}-status`" v-model="status" class="mt-1 w-full">
              <option value="active">{{ t('Active', 'Activo') }}</option>
              <option value="inactive">{{ t('Inactive', 'Inactivo') }}</option>
            </UiSelect>
          </div>
        </div>

        <div class="border-t border-line-divider pt-4">
          <p class="text-[13px] font-semibold text-ink-700">{{ t('Under age & do not contact', 'Menor de edad y no contactar') }}</p>
          <label class="mt-3 flex items-center gap-1.5 text-[13px] text-ink-600">
            <input v-model="isMinor" type="checkbox" class="rounded border-line-control text-brand focus:ring-brand" />
            {{ t('This patient is under age', 'Este paciente es menor de edad') }}
          </label>
          <p v-if="typedAge !== null && typedAge < ADULT_AGE && !isMinor" class="mt-1.5 pl-5 text-[12px] text-warning-text" data-cy="patient-age-minor-hint">
            {{ t(`${typedAge} years old by the date of birth.`, `Tiene ${typedAge} años según la fecha de nacimiento.`) }}
            <UiBtn variant="link" tone="inherit" @click="isMinor = true">{{ t('Mark as under age', 'Marcar como menor') }}</UiBtn>
          </p>
          <p v-else-if="typedAge !== null && typedAge >= ADULT_AGE && isMinor" class="mt-1.5 pl-5 text-[12px] text-warning-text" data-cy="patient-age-adult-hint">
            {{ t(`${typedAge} years old by the date of birth: no longer under age.`, `Tiene ${typedAge} años según la fecha de nacimiento: ya no es menor.`) }}
            <UiBtn variant="link" tone="inherit" @click="isMinor = false">{{ t('Unmark', 'Desmarcar') }}</UiBtn>
          </p>
          <div v-if="isMinor" class="mt-2.5 pl-5">
            <label :class="labelClass">{{ t('Tutor (parent / guardian, must be an existing patient)', 'Tutor (padre/madre o tutor legal, debe ser un paciente existente)') }}</label>
            <div v-if="selectedTutor || tutorUnresolved" class="mt-1 flex items-center gap-2">
              <span class="text-[13px] text-ink-700">{{ selectedTutor ? tutorName(selectedTutor) : t('Linked patient', 'Paciente vinculado') }}</span>
              <UiBtn variant="link" tone="danger" size="sm" data-cy="tutor-remove" @click="removeTutor">{{ t('Remove', 'Quitar') }}</UiBtn>
            </div>
            <div v-else class="relative mt-1">
              <UiInput v-model="tutorSearch" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" :placeholder="t('Search patient by name…', 'Buscar paciente por nombre…')" class="mt-1 w-full" />
              <ul v-if="tutorResults.length > 0" class="absolute z-10 mt-1 w-full rounded-ctl border border-line bg-surface py-1 shadow-popover">
                <li v-for="t in tutorResults" :key="t.id">
                  <button type="button" class="block w-full px-3 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="pickTutor(t)">
                    {{ tutorName(t) }}
                  </button>
                </li>
              </ul>
            </div>
            <label class="mt-2.5 flex items-start gap-1.5 text-[13px] text-ink-600">
              <input v-model="billToTutor" type="checkbox" class="mt-0.5 rounded border-line-control text-brand focus:ring-brand" data-cy="patient-bill-to-tutor" />
              <span>
                {{ t('Facturas in the tutor’s name', 'Facturas a nombre del tutor') }}
                <span class="block text-[11px] text-ink-muted2">{{ t('From now on: their name, address and NIF. Facturas already issued keep the patient’s.', 'A partir de ahora: su nombre, dirección y NIF. Las facturas ya emitidas siguen a nombre del paciente.') }}</span>
              </span>
            </label>
            <p class="mt-1 text-[11px] text-ink-muted2">{{ t('Nothing is sent to the patient themselves, and no marketing goes out for them. Confirmations, reminders and other messages about their visits go to the tutor, once one is linked above.', 'No se envía nada al propio paciente, ni publicidad en su nombre. Las confirmaciones, los recordatorios y los demás mensajes sobre sus citas van al tutor, en cuanto se vincule uno arriba.') }}</p>
          </div>
          <label class="mt-3 flex items-center gap-1.5 text-[13px] text-ink-600">
            <input v-model="doNotContact" type="checkbox" class="rounded border-line-control text-brand focus:ring-brand" />
            {{ t('Do not contact (no campaigns, recalls, reminders or automatic messages; the clinic can still write to them)', 'No contactar (sin campañas, recuperaciones, recordatorios ni mensajes automáticos; la clínica puede seguir escribiéndole)') }}
          </label>
        </div>

        <div class="border-t border-line-divider pt-4">
          <p class="text-[13px] font-semibold text-ink-700">{{ t('Communication preferences', 'Preferencias de comunicación') }}</p>

          <div class="mt-3">
            <label :class="labelClass">{{ t('Marketing channels', 'Canales de marketing') }}</label>
            <div class="mt-1.5 flex flex-wrap gap-4">
              <label v-for="opt in MARKETING_CHANNEL_OPTIONS" :key="opt.value" class="flex items-center gap-1.5 text-[13px] text-ink-600">
                <input v-model="marketingChannels" type="checkbox" :value="opt.value" class="rounded border-line-control text-brand focus:ring-brand" />
                {{ opt.label }}
              </label>
            </div>
          </div>

          <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label :for="`${fieldId}-reminderChannel`" :class="labelClass">{{ t('Reminder type', 'Tipo de recordatorio') }}</label>
              <UiSelect :id="`${fieldId}-reminderChannel`" v-model="reminderChannel" class="mt-1 w-full" data-cy="patient-reminder-channel">
                <option v-for="opt in channelOptions" :key="opt.value" :value="opt.value">{{ t(opt.en, opt.es) }}</option>
              </UiSelect>
              <p v-if="unusedChannelNote(reminderChannel, 'reminder')" class="mt-1 text-[11px] text-ink-muted2">{{ unusedChannelNote(reminderChannel, 'reminder') }}</p>
            </div>
            <div>
              <label :for="`${fieldId}-confirmationChannel`" :class="labelClass">{{ t('Confirmation type', 'Tipo de confirmación') }}</label>
              <UiSelect :id="`${fieldId}-confirmationChannel`" v-model="confirmationChannel" class="mt-1 w-full" data-cy="patient-confirmation-channel">
                <option v-for="opt in channelOptions" :key="opt.value" :value="opt.value">{{ t(opt.en, opt.es) }}</option>
              </UiSelect>
              <p v-if="unusedChannelNote(confirmationChannel, 'confirmation')" class="mt-1 text-[11px] text-ink-muted2">{{ unusedChannelNote(confirmationChannel, 'confirmation') }}</p>
            </div>
          </div>

          <label v-if="offersSms" class="mt-3 flex items-start gap-2 text-[13px] text-ink-700" data-cy="patient-sms-consent">
            <input v-model="smsConsent" type="checkbox" class="mt-0.5 h-4 w-4 shrink-0 accent-ink-900" />
            <span>
              {{ t('Agrees to appointment text messages', 'Acepta recibir SMS de sus citas') }}
              <span class="block text-[11px] text-ink-muted2">{{ t('Tick only when the patient has agreed: in person, on paper, or by phone.', 'Márquelo solo si el paciente lo ha aceptado: en persona, por escrito o por teléfono.') }}</span>
              <span v-if="smsStoppedAt" class="block text-[11px] text-warning-text" data-cy="patient-sms-stopped">{{ t('They replied STOP, so nothing is texted to them. They can text START to the clinic’s number to get messages again.', 'Respondió STOP, así que no se le envía ningún SMS. Para volver a recibirlos tiene que enviar START al número de la clínica.') }}</span>
            </span>
          </label>

          <div class="mt-3">
            <label :class="labelClass" for="patient-reminder-hours">{{ t('Appointment reminder', 'Recordatorio de cita') }}</label>
            <UiSelect id="patient-reminder-hours" v-model="reminderHours" class="mt-1 w-full" data-cy="patient-reminder-hours">
              <option :value="null">{{ reminderTimingLabel(null) }}</option>
              <option v-for="h in reminderHourChoices" :key="h" :value="h">{{ hoursLabel(h) }}</option>
            </UiSelect>
            <p v-if="!clinicRemindersOn" class="mt-1 text-[11px] text-ink-muted2">
              {{ t('Appointment reminders are off for the clinic (Settings > Messages), so none is sent until they are switched on.', 'Los recordatorios de cita están desactivados en la clínica (Ajustes > Mensajes): no se envía ninguno hasta activarlos.') }}
            </p>
          </div>

          <label class="mt-3 flex items-center gap-1.5 text-[13px] text-ink-600">
            <input v-model="invoiceEmailEnabled" type="checkbox" class="rounded border-line-control text-brand focus:ring-brand" />
            {{ t('Email receipt when an appointment is processed', 'Enviar recibo por correo al procesar una cita') }}
          </label>
        </div>
      </form>
    </div>

    <!-- The clinic's own admin fields (Settings > Custom fields). Shown in
         both modes: the dialog opens editing, and the card saves itself. -->
    <PatientsCustomFieldsCard :patient-id="patient.id" section="admin" />

    <div v-if="!editing" class="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div class="rounded-card border border-line bg-surface p-5">
        <p class="text-[13.5px] font-semibold text-ink-700">{{ t('Communication preferences', 'Preferencias de comunicación') }}</p>
        <div class="mt-3 space-y-2.5">
          <div class="flex items-center justify-between gap-3">
            <span class="text-[12.5px] text-ink-muted">{{ t('Reminders', 'Recordatorios') }}</span>
            <UiPill tone="neutral">{{ channelLabel(patient.reminder_channel) }}</UiPill>
          </div>
          <div class="flex items-center justify-between gap-3">
            <span class="text-[12.5px] text-ink-muted">{{ t('Confirmations', 'Confirmaciones') }}</span>
            <UiPill tone="neutral">{{ channelLabel(patient.confirmation_channel) }}</UiPill>
          </div>
          <div v-if="offersSms" class="flex items-center justify-between gap-3" data-cy="patient-sms-consent-status">
            <span class="text-[12.5px] text-ink-muted">{{ t('Text messages', 'SMS') }}</span>
            <span class="text-right text-[12.5px] text-ink-700">{{ smsConsentLabel(patient) }}</span>
          </div>
          <div class="flex items-center justify-between gap-3">
            <span class="text-[12.5px] text-ink-muted">{{ t('Reminder timing', 'Antelación del recordatorio') }}</span>
            <UiPill :tone="patient.appointment_reminder_hours_before === null ? 'neutral' : 'brand'">{{ reminderTimingLabel(patient.appointment_reminder_hours_before) }}</UiPill>
          </div>
          <div class="flex items-center justify-between gap-3">
            <span class="text-[12.5px] text-ink-muted">{{ t('Receipt email', 'Recibo por correo') }}</span>
            <UiPill :tone="patient.invoice_email_enabled ? 'success' : 'neutral'">{{ patient.invoice_email_enabled ? t('Enabled', 'Activado') : t('Disabled', 'Desactivado') }}</UiPill>
          </div>
          <div class="flex items-start justify-between gap-3">
            <span class="text-[12.5px] text-ink-muted">{{ t('Marketing', 'Marketing') }}</span>
            <div class="flex flex-wrap justify-end gap-1">
              <UiPill v-if="patient.marketing_channels.length === 0" tone="neutral">{{ t('None', 'Ninguno') }}</UiPill>
              <UiPill v-for="ch in patient.marketing_channels" :key="ch" tone="brand">{{ channelLabel(ch) }}</UiPill>
            </div>
          </div>
        </div>
      </div>
    </div>
    </div>

    <template v-if="editing" #footer>
      <p v-if="error" role="alert" class="mr-auto text-[13px] text-danger-text" data-cy="patient-details-error">{{ error }}</p>
      <UiBtn :disabled="saving" @click="requestClose('view')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn type="submit" :form="formId" variant="primary" :loading="saving" data-cy="patient-details-save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
    </template>
  </UiModal>

  <!-- In <body> like the dialog it asks over, so nothing on the page can put it underneath. -->
  <Teleport to="body">
    <UiConfirmDialog
      v-if="discardAsk"
      :title="t('Discard changes?', '¿Descartar los cambios?')"
      :confirm-label="t('Discard', 'Descartar')"
      :cancel-label="t('Keep editing', 'Seguir editando')"
      @confirm="leave(discardAsk ?? 'close')"
      @cancel="discardAsk = null"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('Your changes will be lost.', 'Tus cambios se perderán.') }}</p>
    </UiConfirmDialog>
  </Teleport>
</template>
