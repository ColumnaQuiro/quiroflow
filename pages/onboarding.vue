<script setup lang="ts">
import { COUNTRIES } from '~/utils/countries'
import type { AccountRegion } from '~/utils/money'
import { looksLikePhoneNumber, toE164Loose } from '~/utils/phone'
import { previewSlug } from '~/components/onboarding/previewFixtures'
import { hasBusinessHoursConfigured, type BusinessHours } from '~/utils/businessHours'
import { fullWeek, hoursProblems, normalizeHours } from '~/utils/clinicHours'
import { clinicZoneForCountry, countryForZone, utcOffsetLabel, zoneFromId, zoneInCountry } from '~/utils/timeZones'
import { CLINIC_TYPE_KEYS, CLINIC_TYPE_PROFILES, defaultHiddenModules, orderedClinicTypes, startingAppointmentTypes, type ClinicTypeKey } from '~/utils/clinicTypes'

definePageMeta({ layout: false })

const supabase = useSupabaseClient()
// This screen changes the clinic's appointment types: whatever it did, the
// shared list is read again the next time a screen needs it.
onBeforeUnmount(invalidateAppointmentTypeDirectory)
const user = useSupabaseUser()
const route = useRoute()
const store = useAccountStore()
const t = useT()

// Steps 2-6 of the sign-up (signup.vue is step 1): the clinic, what kind of
// clinic it is, its hours, who treats there, and the end. Preferences (theme,
// language) left the flow -- the language already follows the sign-in toggle
// and the browser, the theme stays on System, and both live in Account -- and
// "Coming from other software?" moved into the last screen, where choosing a
// program opens its importer at once instead of being remembered for later.
type Step = 'form' | 'type' | 'hours' | 'team' | 'launch'
const step = ref<Step>('form')
const stepNumber = computed(() => ({ form: 2, type: 3, hours: 4, team: 5, launch: 6 })[step.value])

const ownerName = ref('')
const ownerNameError = ref('')
const nameInput = ref<{ focus: () => void } | null>(null)
// A number QuiroFlow can reach the person signing up on. Stored on the
// account (accounts.owner_phone) and sent in the new-account email; patients
// never see it.
const ownerPhone = ref('')
const ownerPhoneError = ref('')
const phoneInput = ref<{ focus: () => void } | null>(null)
// One name for the clinic. It used to be two -- the "practice" (the account)
// and its "first clinic" -- which most people signing up read as the same
// question asked twice. The account and its first clinic now start with the
// same name; a second clinic is added, and named, in Settings › Clinics.
const clinicName = ref('')
const clinicNameError = ref('')
const clinicInput = ref<{ focus: () => void } | null>(null)
// The country the clinic is in (clinics.country). It also becomes the
// account's default dial code -- the manual "add a number" field, the
// new-patient forms, the public booking page and an import's fallback all
// read that -- which is what stops a clinic outside Spain from silently
// storing Spanish numbers.
//
// Guessed from where the browser's clock is set, then from the region of its
// language, so most practices never touch it; anything unrecognised lands on
// ES. The clock comes first because the language misleads: an owner in
// Valencia with an en-GB browser was offered the United Kingdom.
const country = ref('ES')

// Where the clinic works (accounts.region): Europe or the United States. It
// decides the currency every amount is in, euros or dollars (utils/money.ts),
// and which countries the picker below offers. Guessed with the country, so
// a clinic in Texas finds "United States" already chosen; the prices
// themselves are not shown here -- the person picking does not need to know
// what a region changes to pick theirs.
const clinicRegion = ref<AccountRegion>('eu')
const REGIONS: { key: AccountRegion; flag: string; label: () => string }[] = [
  { key: 'eu', flag: 'EU', label: () => t('Europe', 'Europa') },
  { key: 'us', flag: 'US', label: () => t('United States', 'Estados Unidos') },
]
// The picker offers the region's countries: the United States alone, or
// everything else.
const US_ONLY = ['US']
function pickRegion(key: AccountRegion) {
  clinicRegion.value = key
  if (key === 'us') country.value = 'US'
  else if (country.value === 'US') country.value = 'ES'
}

// Guessed on the client only: this page server-renders, and `navigator`
// doesn't exist there. Starting at ES and correcting on mount keeps the
// server and client markup identical.
onMounted(() => {
  const fromZone = countryForZone(browserZone())
  if (fromZone && COUNTRIES.some((c) => c.code === fromZone)) {
    country.value = fromZone
  } else {
    try {
      const region = new Intl.Locale(navigator.language || 'es-ES').maximize().region
      // Never the United States from the language alone: en-US is what a
      // great many browsers in Europe ship with, and choosing it moves the
      // clinic to dollars. Only a clock set in the US says that.
      if (region && region !== 'US' && COUNTRIES.some((c) => c.code === region)) country.value = region
    } catch {
      // An exotic or missing navigator.language just leaves the default.
    }
  }
  timezone.value = clinicZoneForCountry(country.value, browserZone())
  // Coming back to this step after the account exists: what was saved.
  clinicRegion.value = store.accountId ? store.region : country.value === 'US' ? 'us' : 'eu'
})

// The clinic's time zone (clinics.timezone), worked out from the country and
// believing the browser when it is in one of that country's zones -- the only
// way to tell Canarias from the Peninsula -- and shown with the hours, where
// it can be changed.
const timezone = ref('Europe/Madrid')
const zonePickerOpen = ref(false)
function browserZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null
  } catch {
    return null
  }
}
// A zone picked by hand survives a change of country only while it is still
// one of that country's.
watch(country, (code) => {
  if (!zoneInCountry(timezone.value, code)) timezone.value = clinicZoneForCountry(code, browserZone())
})
const zoneLabel = computed(() => `${zoneFromId(timezone.value).city} (${utcOffsetLabel(timezone.value)})`)

// The clinic's opening hours (clinics.business_hours). A clinic created
// without them has every day empty, which the booking page reads as nobody to
// offer. So the page asks, starting from the week most clinics keep.
const MORNING_AND_AFTERNOON: [string, string][] = [['09:00', '14:00'], ['16:00', '20:00']]
const TYPICAL_WEEK: BusinessHours = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, MORNING_AND_AFTERNOON]))
const hours = ref<BusinessHours>(fullWeek(TYPICAL_WEEK))
const hoursProblemsByDay = computed(() => hoursProblems(hours.value))
const hoursError = ref('')
const savingHours = ref<'' | 'save' | 'later'>('')

// Read by useSetupChecklist: hours saved through "Set up later" are the
// typical week, not the clinic's, so the setup list keeps "Your clinic and its
// hours" open until somebody saves them from Settings.
const hoursReviewKey = computed(() => `setup-hours-review:${store.accountId}`)

async function writeHours(value: BusinessHours) {
  const clinicId = store.clinics[0]?.id
  if (!clinicId) return false
  const { error: updateError } = await supabase
    .from('clinics')
    .update({ business_hours: normalizeHours(value), timezone: timezone.value })
    .eq('id', clinicId)
  return !updateError
}

async function saveHours() {
  if (savingHours.value) return
  hoursError.value = ''
  if (Object.keys(hoursProblemsByDay.value).length > 0) {
    hoursError.value = t('Fix the times marked in red.', 'Corrige las horas marcadas en rojo.')
    return
  }
  if (!hasBusinessHoursConfigured(hours.value)) {
    hoursError.value = t('Switch on at least one day you open.', 'Activa al menos un día en que abras.')
    return
  }
  savingHours.value = 'save'
  const ok = await writeHours(hours.value)
  savingHours.value = ''
  if (!ok) {
    hoursError.value = t('The hours weren’t saved. Try again.', 'No se ha guardado el horario. Inténtalo de nuevo.')
    return
  }
  try {
    localStorage.removeItem(hoursReviewKey.value)
  } catch {
    // Nothing to clear.
  }
  step.value = 'team'
}

// "Set up later": the clinic still needs hours, or its booking page offers
// nobody, so the typical week is saved -- and the setup list is told to ask
// again.
async function hoursLater() {
  if (savingHours.value) return
  hoursError.value = ''
  savingHours.value = 'later'
  const ok = await writeHours(fullWeek(TYPICAL_WEEK))
  savingHours.value = ''
  if (!ok) {
    hoursError.value = t('The hours weren’t saved. Try again.', 'No se ha guardado el horario. Inténtalo de nuevo.')
    return
  }
  hours.value = fullWeek(TYPICAL_WEEK)
  try {
    localStorage.setItem(hoursReviewKey.value, '1')
  } catch {
    // Private mode: the list simply ticks hours as done.
  }
  step.value = 'team'
}

const error = ref('')
const loading = ref(false)

// Moving focus to the new heading is what tells a screen reader the step
// changed.
const headingEl = ref<HTMLElement | null>(null)
watch(step, async () => {
  await nextTick()
  headingEl.value?.focus()
})

// True once the account exists -- which, on this page, only happens after
// step 2 has been submitted once and the person has come Back.
// create_account_with_owner refuses a second account outright, so submitting
// step 2 again edits what is already there instead.
const alreadyCreated = computed(() => !!store.accountId)

// A clinic that already invited this address. get_my_open_invite finds it by
// the confirmed email, and joining is offered before the form, which stays one
// click away. ?own is /join's "set up my own practice instead".
const inviteOffer = ref<{ token: string; account_name: string; role_name: string } | null>(null)
const inviteDeclined = ref(false)
const showInviteOffer = computed(
  () => step.value === 'form' && !alreadyCreated.value && !!inviteOffer.value && !inviteDeclined.value,
)

onMounted(async () => {
  if (alreadyCreated.value || route.query.own) return
  const { data } = await supabase.rpc('get_my_open_invite')
  inviteOffer.value = data?.[0] ?? null
})

async function joinInvitingPractice() {
  if (!inviteOffer.value) return
  // /join accepts whatever token is stored here for a signed-in person.
  localStorage.setItem('pending_invite_token', inviteOffer.value.token)
  await navigateTo('/join')
}

async function declineInvite() {
  inviteDeclined.value = true
  await nextTick()
  headingEl.value?.focus()
}

// Blind Spot on its own (accounts.product = 'blind_spot'): asked for by a
// sign-up link with ?product=blind-spot, and offered here as a box to tick.
const blindSpotOnly = ref(false)
onMounted(() => {
  try {
    blindSpotOnly.value = localStorage.getItem('signup_product') === 'blind_spot'
  } catch {
    // private mode: the box starts unticked
  }
})

async function startBlindSpotOnly() {
  await useStaffFetch('/api/blind-spot/product', { method: 'POST', body: { product: 'blind_spot' } })
  try {
    localStorage.removeItem('signup_product')
  } catch {
    // nothing to clear
  }
  store.reset()
  await store.load()
  await navigateTo('/blind-spot')
}

// The owner is created as a practitioner -- most people signing up treat
// patients -- and "I see patients too" on the team step turns it off for a
// practice run by a manager.
async function createPractice() {
  const { error: rpcError } = await supabase.rpc('create_account_with_owner', {
    p_account_name: clinicName.value.trim(),
    p_clinic_name: clinicName.value.trim(),
    p_owner_name: ownerName.value.trim(),
    p_referred_by_slug: localStorage.getItem('signup_referred_by') || null,
    p_default_phone_country: country.value,
    p_owner_is_practitioner: true,
    p_clinic_country: country.value,
    p_owner_phone: ownerPhoneE164(),
    p_clinic_timezone: timezone.value,
  })
  if (rpcError) return rpcError.message
  localStorage.removeItem('signup_referred_by')
  store.reset()
  await store.load()
  // Every account starts in Europe; a US one says so before anything is
  // priced. A failure here is the form's error, and saving again (now as an
  // update) writes it.
  if (clinicRegion.value !== 'eu' && store.accountId) {
    const { error: regionError } = await supabase.from('accounts').update({ region: clinicRegion.value }).eq('id', store.accountId)
    if (regionError) return regionError.message
    store.reset()
    await store.load()
  }
  // Best-effort: if this fails, the clinic still works, its booking subdomain
  // just needs adding by hand.
  try {
    await useStaffFetch('/api/internal/register-clinic-subdomain', { method: 'POST' })
  } catch {
    // ignore
  }
  // Also best-effort: this is what turns a new account into something a human
  // finds out about, with the attribution signup.vue parked.
  try {
    let attribution: unknown = null
    const stored = localStorage.getItem('signup_attribution')
    if (stored) attribution = JSON.parse(stored)
    await useStaffFetch('/api/internal/notify-new-account', { method: 'POST', body: { attribution } })
    localStorage.removeItem('signup_attribution')
  } catch {
    // ignore
  }
  return null
}

// Stored as E.164 when it parses, so whoever reads the new-account email can
// dial it from anywhere; as typed when it does not, rather than lost.
function ownerPhoneE164() {
  const typed = ownerPhone.value.trim()
  const e164 = toE164Loose(typed, country.value)
  return e164 ? `+${e164}` : typed
}

// The same answers, written to the rows the RPC created. Renaming leaves the
// booking slug alone, exactly as renaming a clinic from Settings does.
async function updatePractice() {
  const clinicId = store.clinics[0]?.id
  const { error: accountError } = await supabase
    .from('accounts')
    .update({ name: clinicName.value.trim(), default_phone_country: country.value, owner_phone: ownerPhoneE164(), region: clinicRegion.value })
    .eq('id', store.accountId!)
  if (accountError) return accountError.message

  if (clinicId) {
    const { error: clinicError } = await supabase
      .from('clinics')
      .update({ name: clinicName.value.trim(), country: country.value, timezone: timezone.value })
      .eq('id', clinicId)
    if (clinicError) return clinicError.message
  }

  const { error: memberError } = await supabase.from('team_members').update({ full_name: ownerName.value.trim() }).eq('id', store.teamMember!.id)
  if (memberError) return memberError.message
  invalidateTeamDirectory()

  store.reset()
  await store.load()
  return null
}

// What the database said, kept for support but shown under a sentence a
// clinic owner can act on.
const errorDetail = ref('')

async function onSubmit() {
  if (loading.value) return
  error.value = ''
  errorDetail.value = ''
  ownerNameError.value = ''
  ownerPhoneError.value = ''
  clinicNameError.value = ''
  if (!ownerName.value.trim()) ownerNameError.value = t('Enter your name.', 'Escribe tu nombre.')
  if (!looksLikePhoneNumber(ownerPhone.value.trim(), country.value)) {
    ownerPhoneError.value = t('Enter a phone number we can reach you on.', 'Escribe un teléfono en el que podamos localizarte.')
  }
  if (!clinicName.value.trim()) clinicNameError.value = t('Name your clinic.', 'Ponle nombre a tu clínica.')
  const firstInvalid = ownerNameError.value ? nameInput : ownerPhoneError.value ? phoneInput : clinicNameError.value ? clinicInput : null
  if (firstInvalid) {
    firstInvalid.value?.focus()
    return
  }
  loading.value = true
  const creating = !alreadyCreated.value
  const message = alreadyCreated.value ? await updatePractice() : await createPractice()
  loading.value = false
  if (message) {
    error.value = alreadyCreated.value
      ? t('Your changes weren’t saved. Try again.', 'No se han guardado los cambios. Inténtalo de nuevo.')
      : t('The clinic wasn’t created. Try again.', 'No se ha creado la clínica. Inténtalo de nuevo.')
    errorDetail.value = message
    return
  }
  if (creating && blindSpotOnly.value) {
    try {
      await startBlindSpotOnly()
      return
    } catch {
      // The account exists; it carries on as the whole product.
    }
  }
  step.value = 'type'
}

// ---- Step 3: what kind of clinic it is ----
//
// Stored on the account (accounts.clinic_types), several allowed: a clinic
// with physiotherapy and nutrition under one roof ticks both. What it changes
// today is what the clinic starts with: the appointment types of its kind
// ("Primera visita" and "Ajuste", "Primera sesión" and "Sesión"...), so the
// calendar can be booked from the first minute, and the modules its kind does
// not use start switched off (accounts.hidden_modules). The words across the
// app follow the same column (utils/clinicTypes.ts, useClinicType).
const clinicTypes = ref<ClinicTypeKey[]>([])
const typeError = ref('')
const savingType = ref(false)

function toggleClinicType(key: ClinicTypeKey) {
  typeError.value = ''
  clinicTypes.value = clinicTypes.value.includes(key) ? clinicTypes.value.filter((k) => k !== key) : [...clinicTypes.value, key]
}

// The appointment types this page made, and for which answer, so that Back
// and a different answer swap them instead of adding a second set.
const seededTypes = ref<{ ids: string[]; signature: string }>({ ids: [], signature: '' })

async function seedAppointmentTypes(picked: ClinicTypeKey[]) {
  // Named in the language of the person signing up. Two kinds can share a name
  // in one language and not another (Portuguese calls a first visit and a
  // first consultation the same), and active names are unique per account,
  // so each name goes in once.
  const seen = new Set<string>()
  const rows = startingAppointmentTypes(picked)
    .map((r) => ({ ...r, label: t(r.name.en, r.name.es) }))
    .filter((r) => !seen.has(r.label.toLocaleLowerCase()) && !!seen.add(r.label.toLocaleLowerCase()))
  const signature = rows.map((r) => r.label).join('|')
  if (seededTypes.value.ids.length) {
    if (seededTypes.value.signature === signature) return
    // Made a moment ago on this page: nothing can have been booked with them.
    const { error: deleteError } = await supabase.from('appointment_types').delete().in('id', seededTypes.value.ids)
    if (deleteError) throw deleteError
    seededTypes.value = { ids: [], signature: '' }
  } else {
    // Types that are already there were made by someone (a reload after this
    // step, or an importer): the clinic's own list wins over a starting one.
    const { count, error: countError } = await supabase
      .from('appointment_types')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', store.accountId!)
    if (countError) throw countError
    if (count) return
  }
  const { data, error: insertError } = await supabase
    .from('appointment_types')
    .insert(
      rows.map((r) => ({
        account_id: store.accountId!,
        name: r.label,
        duration_minutes: r.durationMinutes,
        stage: r.stage,
      })),
    )
    .select('id')
  if (insertError) throw insertError
  seededTypes.value = { ids: (data ?? []).map((d) => d.id), signature }
}

async function saveClinicType() {
  if (savingType.value) return
  typeError.value = ''
  errorDetail.value = ''
  const picked = orderedClinicTypes(clinicTypes.value)
  if (!picked.length) {
    typeError.value = t('Tick at least one.', 'Marca al menos una.')
    return
  }
  savingType.value = true
  try {
    // The type's starting set of modules comes with it: a psychologist starts
    // without listings, posture, exercises or pain on arrival.
    const { error: accountError } = await supabase
      .from('accounts')
      .update({ clinic_types: picked, hidden_modules: defaultHiddenModules(picked) })
      .eq('id', store.accountId!)
    if (accountError) throw accountError
    await seedAppointmentTypes(picked)
    step.value = 'hours'
  } catch (e: unknown) {
    typeError.value = t('Your answer wasn’t saved. Try again.', 'No se ha guardado tu respuesta. Inténtalo de nuevo.')
    errorDetail.value = (e as { message?: string })?.message ?? ''
  } finally {
    savingType.value = false
  }
}

// Step 2's Back is the only one that leaves the page: the auth user already
// exists, so going back to step 1 means becoming signed-out again. Nothing is
// lost; signing in with the same address lands straight back here.
async function backToSignup() {
  await supabase.auth.signOut({ scope: 'local' })
  await navigateTo('/signup')
}

// ---- Step 5: who treats patients ----
//
// Each practitioner gets a column in the calendar. They are invited through
// the same account_invites rows Settings › Team creates, so an invite made
// here is listed, resent and revoked there like any other. With an email the
// invitation goes out when they press Continue; without one the invite waits
// in Settings › Team for its link to be shared by hand.
const ownerTreats = ref(true)
interface Colleague {
  name: string
  email: string
  /** Set once the invite row exists, so Back and Continue do not invite twice. */
  inviteId?: string
}
const colleagues = ref<Colleague[]>([])
const newName = ref('')
const newEmail = ref('')
const newError = ref('')
const teamError = ref('')
const savingTeam = ref(false)
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function addColleague() {
  newError.value = ''
  const name = newName.value.trim()
  const email = newEmail.value.trim()
  if (!name) {
    newError.value = t('Write their name.', 'Escribe su nombre.')
    return
  }
  if (email && !EMAIL.test(email)) {
    newError.value = t('That doesn’t look like an email address.', 'Eso no parece un correo electrónico.')
    return
  }
  colleagues.value.push({ name, email })
  newName.value = ''
  newEmail.value = ''
}

async function removeColleague(index: number) {
  const removed = colleagues.value[index]
  colleagues.value.splice(index, 1)
  // Already invited on an earlier Continue: take the invite back too.
  if (removed?.inviteId) await supabase.from('account_invites').delete().eq('id', removed.inviteId)
}

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase()
}

const practitionerColumns = computed(() => [
  ...(ownerTreats.value ? [ownerName.value.trim() || t('You', 'Tú')] : []),
  ...colleagues.value.map((c) => c.name),
])

async function saveTeam() {
  if (savingTeam.value) return
  teamError.value = ''
  // A name typed but not added is almost always meant to be added.
  if (newName.value.trim()) {
    addColleague()
    if (newError.value) return
  }
  savingTeam.value = true
  try {
    // Written every time rather than when it changed: the store does not
    // carry is_practitioner, and one update is cheaper than a read for it.
    if (store.teamMember) {
      const { error: memberError } = await supabase.from('team_members').update({ is_practitioner: ownerTreats.value }).eq('id', store.teamMember.id)
      if (memberError) throw memberError
      invalidateTeamDirectory()
    }
    const pending = colleagues.value.filter((c) => !c.inviteId)
    if (pending.length) {
      const { data: roles } = await supabase.from('account_roles').select('id, name')
      const practitionerRole = roles?.find((r) => r.name === 'Practitioner') ?? roles?.find((r) => r.name !== 'Owner')
      if (!practitionerRole) throw new Error('No practitioner role')
      for (const c of pending) {
        const { data, error: insertError } = await supabase
          .from('account_invites')
          .insert({
            account_id: store.accountId,
            email: c.email || null,
            full_name: c.name,
            role_id: practitionerRole.id,
            role: 'practitioner',
            is_practitioner: true,
            clinic_ids: store.clinics.map((cl) => cl.id),
          } as never)
          .select('id')
          .single()
        if (insertError || !data) throw insertError ?? new Error('Invite not created')
        c.inviteId = (data as { id: string }).id
        // A failed email leaves the invite in Settings › Team, where it can
        // be sent again; it is no reason to stop the sign-up.
        if (c.email) await useStaffFetch('/api/invites/send', { method: 'POST', body: { inviteId: c.inviteId } }).catch(() => {})
      }
    }
    store.reset()
    await store.load()
    step.value = 'launch'
  } catch (e: unknown) {
    teamError.value = t('Your team wasn’t saved. Try again.', 'No se ha guardado tu equipo. Inténtalo de nuevo.')
    errorDetail.value = (e as { message?: string })?.message ?? ''
  } finally {
    savingTeam.value = false
  }
}

// ---- Step 6: done, and where the records are coming from ----
const firstName = computed(() => ownerName.value.trim().split(/\s+/)[0] ?? '')
const IMPORTERS = computed(() => [
  { key: 'practicehub', title: 'PracticeHub', body: t('Patients, visits, bonos, invoices, notes and files', 'Pacientes, citas, bonos, facturas, notas y archivos'), to: '/settings/import?source=practicehub' },
  { key: 'quirocitas', title: 'Quirocitas', body: t('Patients, visits and invoices', 'Pacientes, citas y facturas'), to: '/settings/import?source=quirocitas' },
  { key: 'quirohiro', title: 'QuiroHiro', body: t('Patients, visits, records, notes and payments', 'Pacientes, citas, fichas, notas y pagos'), to: '/settings/import?source=quirohiro' },
  { key: 'other', title: t('Another program', 'Otro programa'), body: t('Patients from a CSV file', 'Pacientes desde un archivo CSV'), to: '/patients/import' },
])

// «Probar con datos de ejemplo»: an invented practice to look around in
// (useSampleData), deleted again from the dashboard's banner. Nothing is sent
// to its patients and no factura can be issued for them.
const sampleData = useSampleData()
const loadingSample = ref(false)
const sampleError = ref('')
async function trySampleData() {
  loadingSample.value = true
  sampleError.value = ''
  try {
    await sampleData.load()
    await navigateTo('/dashboard')
  } catch {
    sampleError.value = t('The sample data wasn’t loaded. Try again.', 'No se han cargado los datos de ejemplo. Inténtalo de nuevo.')
  } finally {
    loadingSample.value = false
  }
}
</script>

<template>
  <OnboardingLayout align="start">
    <template #stepper>
      <OnboardingStepper :current="stepNumber" />
    </template>

    <template v-if="showInviteOffer && inviteOffer" #heading>
      <h1 ref="headingEl" tabindex="-1" class="text-[24px] font-semibold leading-[1.2] tracking-tightTitle text-ink-900 outline-none lg:text-[28px]">
        {{ t(`You've been invited to ${inviteOffer.account_name}`, `${inviteOffer.account_name} te ha invitado`) }}
      </h1>
      <p class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted lg:text-[15px]">
        {{
          t(
            `${inviteOffer.account_name} has invited this email address to join their team as ${inviteOffer.role_name}. Join them to work in their calendar and with their patients.`,
            `${inviteOffer.account_name} ha invitado a este email a unirse a su equipo como ${inviteOffer.role_name}. Únete para trabajar con su agenda y sus pacientes.`,
          )
        }}
      </p>
    </template>

    <template v-else-if="step === 'form'" #heading>
      <h1 ref="headingEl" tabindex="-1" class="text-[24px] font-semibold leading-[1.2] tracking-tightTitle text-ink-900 outline-none lg:text-[28px]">
        {{ t('Your clinic', 'Tu clínica') }}
      </h1>
      <p class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted lg:text-[15px]">
        {{ t('Its name is enough to start.', 'Con el nombre basta para empezar.') }}
      </p>
    </template>

    <template v-else-if="step === 'type'" #heading>
      <h1 ref="headingEl" tabindex="-1" class="text-[24px] font-semibold leading-[1.2] tracking-tightTitle text-ink-900 outline-none lg:text-[28px]">
        {{ t('What kind of clinic is it?', '¿Qué tipo de clínica es?') }}
      </h1>
      <p class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted lg:text-[15px]">
        {{
          t(
            'We show you only what you will use, and call things what you call them. You can tick more than one.',
            'Te enseñamos solo lo que vas a usar y llamamos a las cosas como las llamas tú. Puedes marcar varias.',
          )
        }}
      </p>
    </template>

    <template v-else-if="step === 'hours'" #heading>
      <h1 ref="headingEl" tabindex="-1" class="text-[24px] font-semibold leading-[1.2] tracking-tightTitle text-ink-900 outline-none lg:text-[28px]">
        {{ t(`When is ${clinicName} open?`, `¿Cuándo abre ${clinicName}?`) }}
      </h1>
      <p class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted lg:text-[15px]">
        {{ t('Your booking page only offers times within these hours.', 'Tu página de reservas solo ofrece horas dentro de este horario.') }}
      </p>
    </template>

    <template v-else-if="step === 'team'" #heading>
      <h1 ref="headingEl" tabindex="-1" class="text-[24px] font-semibold leading-[1.2] tracking-tightTitle text-ink-900 outline-none lg:text-[28px]">
        {{ t('Who sees patients at the clinic?', '¿Quién atiende en la clínica?') }}
      </h1>
      <p class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted lg:text-[15px]">
        {{
          t(
            'Each practitioner gets a column in the calendar. Front desk and admin staff you add later, in Settings › Team.',
            'Cada profesional tiene su columna en la agenda. Recepción y administración las añades luego, en Ajustes › Equipo.',
          )
        }}
      </p>
    </template>

    <template v-else #heading>
      <h1 ref="headingEl" tabindex="-1" class="text-[24px] font-semibold leading-[1.2] tracking-tightTitle text-ink-900 outline-none lg:text-[28px]">
        {{ t(`You're all set`, 'Todo listo') }}
      </h1>
      <p class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted lg:text-[15px]" data-cy="onboarding-launch-summary">
        {{ t(`${store.accountName || clinicName} is up and running.`, `${store.accountName || clinicName} ya está en marcha.`) }}
      </p>
    </template>

    <template #form>
      <!-- Step 2: an invite waiting for this address -->
      <div v-if="showInviteOffer && inviteOffer" class="mt-6 flex flex-col gap-3 lg:mt-7" data-cy="onboarding-invite-offer">
        <dl class="mb-3 divide-y divide-line-divider border-y border-line-divider text-[14px]">
          <div class="flex gap-4 py-3">
            <dt class="w-[120px] shrink-0 text-ink-muted">{{ t('Clinic', 'Clínica') }}</dt>
            <dd class="min-w-0 truncate text-ink-900">{{ inviteOffer.account_name }}</dd>
          </div>
          <div class="flex gap-4 py-3">
            <dt class="w-[120px] shrink-0 text-ink-muted">{{ t('Your role', 'Tu papel') }}</dt>
            <dd class="min-w-0 truncate text-ink-900">{{ inviteOffer.role_name }}</dd>
          </div>
          <div class="flex gap-4 py-3">
            <dt class="w-[120px] shrink-0 text-ink-muted">{{ t('With the email', 'Con el correo') }}</dt>
            <dd class="min-w-0 truncate text-ink-900">{{ user?.email }}</dd>
          </div>
        </dl>
        <OnboardingPrimaryButton type="button" data-cy="onboarding-join-invite" @click="joinInvitingPractice">
          {{ t(`Join ${inviteOffer.account_name}`, `Unirme a ${inviteOffer.account_name}`) }}
        </OnboardingPrimaryButton>
        <button type="button" class="h-10 text-[14px] text-ink-muted hover:text-ink-900" data-cy="onboarding-decline-invite" @click="declineInvite">
          {{ t('Set up my own clinic instead', 'Prefiero crear mi propia clínica') }}
        </button>
      </div>

      <!-- Step 2: the clinic -->
      <form v-else-if="step === 'form'" class="mt-6 flex flex-col gap-[18px] lg:mt-7" novalidate @submit.prevent="onSubmit">
        <div class="grid grid-cols-1 gap-[18px] sm:grid-cols-2 sm:gap-3">
          <OnboardingFormField id="owner-name" :label="t('Your name', 'Tu nombre')" :error="ownerNameError">
            <OnboardingTextInput
              id="owner-name"
              ref="nameInput"
              v-model="ownerName"
              autocomplete="name"
              required
              :readonly="loading"
              :invalid="!!ownerNameError"
              :described-by="ownerNameError ? 'owner-name-error' : undefined"
            />
          </OnboardingFormField>
          <OnboardingFormField id="owner-phone" :label="t('Your phone', 'Tu teléfono')" :error="ownerPhoneError">
            <OnboardingTextInput
              id="owner-phone"
              ref="phoneInput"
              v-model="ownerPhone"
              type="tel"
              autocomplete="tel"
              required
              :readonly="loading"
              :invalid="!!ownerPhoneError"
              :described-by="ownerPhoneError ? 'owner-phone-error' : 'owner-phone-note'"
              placeholder="600 00 00 00"
              data-test="owner-phone"
            />
          </OnboardingFormField>
        </div>
        <p id="owner-phone-note" class="-mt-2.5 text-[12.5px] leading-[1.45] text-ink-muted">
          {{ t('Only we use it, to help you get started.', 'Solo lo usamos nosotros, para ayudarte a empezar.') }}
        </p>

        <OnboardingFormField
          id="clinic-name"
          :label="t('Clinic name', 'Nombre de la clínica')"
          :description="t(`Your booking page: ${previewSlug(clinicName) || 'your-clinic'}.app.quiroflow.com`, `Tu página de reservas: ${previewSlug(clinicName) || 'tu-clinica'}.app.quiroflow.com`)"
          :error="clinicNameError"
        >
          <OnboardingTextInput
            id="clinic-name"
            ref="clinicInput"
            v-model="clinicName"
            required
            :readonly="loading"
            :invalid="!!clinicNameError"
            :described-by="[clinicNameError && 'clinic-name-error', 'clinic-name-description'].filter(Boolean).join(' ')"
          />
        </OnboardingFormField>

        <fieldset class="m-0 flex flex-col gap-1.5 border-0 p-0" data-test="clinic-region">
          <legend class="mb-1.5 block text-[14px] font-normal text-ink-700">{{ t('Where you work', 'Dónde trabajas') }}</legend>
          <div role="radiogroup" :aria-label="t('Where you work', 'Dónde trabajas')" class="divide-y divide-line-divider border-b border-line-divider">
            <button
              v-for="r in REGIONS"
              :key="r.key"
              type="button"
              role="radio"
              :aria-checked="clinicRegion === r.key"
              :disabled="loading"
              :data-test="`clinic-region-${r.key}`"
              class="flex min-h-[48px] w-full items-center gap-3 px-0.5 text-left text-[14.5px] font-medium text-ink-900"
              @click="pickRegion(r.key)"
            >
              <span
                aria-hidden="true"
                class="h-[18px] w-[18px] shrink-0 rounded-full"
                :class="clinicRegion === r.key ? 'border-[5px] border-ink-900' : 'border-[1.5px] border-line-control'"
              />
              <OnboardingCountryFlag :code="r.flag" :width="22" />
              {{ r.label() }}
            </button>
          </div>
        </fieldset>

        <OnboardingFormField id="clinic-country" :label="t('Country', 'País')">
          <OnboardingCountrySelect
            id="clinic-country"
            v-model="country"
            :dial="false"
            :only="clinicRegion === 'us' ? US_ONLY : null"
            :exclude="clinicRegion === 'eu' ? US_ONLY : null"
            data-test="clinic-country"
          />
        </OnboardingFormField>

        <p class="text-[12.5px] leading-[1.45] text-ink-muted">
          {{ t('More than one clinic? Add the others later in Settings › Clinics.', '¿Tienes más de una clínica? Las añades después en Ajustes › Clínicas.') }}
        </p>

        <label v-if="!alreadyCreated && blindSpotOnly" class="flex cursor-pointer items-start gap-2.5 border-t border-line-divider pt-4" data-cy="onboarding-blind-spot-only">
          <input v-model="blindSpotOnly" type="checkbox" class="mt-0.5 accent-ink-900" />
          <span class="text-[13px] leading-[1.45] text-ink-700">
            {{ t('I only want Blind Spot', 'Solo quiero Blind Spot') }}
            <span class="block text-ink-muted">{{ t('The blind spot test, its maps and reports, without the diary or invoicing. You can move to the whole of QuiroFlow later.', 'La prueba de punto ciego, sus mapas e informes, sin agenda ni facturación. Puedes pasar a QuiroFlow completo cuando quieras.') }}</span>
          </span>
        </label>

        <div v-if="error" role="alert" class="text-[12.5px] leading-[1.45] text-danger-text">
          <p>
            {{ error }}
            {{ t('If it keeps happening, write to', 'Si vuelve a pasar, escríbenos a') }}
            <a href="mailto:hola@quiroflow.com" class="font-normal underline">hola@quiroflow.com</a>.
          </p>
          <p v-if="errorDetail" class="mt-1 text-ink-muted">{{ t('Details:', 'Detalle:') }} {{ errorDetail }}</p>
        </div>

        <div class="mt-1 flex items-center gap-3">
          <OnboardingBackLink :disabled="loading" @click="backToSignup">{{ t('Back', 'Atrás') }}</OnboardingBackLink>
          <span class="flex-1" />
          <OnboardingPrimaryButton class="!w-auto px-6" :loading="loading" :loading-label="t('Setting up…', 'Configurando…')">
            {{ alreadyCreated ? t('Save and continue', 'Guardar y continuar') : t('Create clinic', 'Crear clínica') }}
          </OnboardingPrimaryButton>
        </div>
      </form>

      <!-- Step 3: what kind of clinic -->
      <div v-else-if="step === 'type'" class="mt-5 flex flex-col gap-4" data-cy="onboarding-type">
        <div role="group" :aria-label="t('Kind of clinic', 'Tipo de clínica')" class="border-b border-line-divider">
          <button
            v-for="key in CLINIC_TYPE_KEYS"
            :key="key"
            type="button"
            role="checkbox"
            :aria-checked="clinicTypes.includes(key)"
            class="flex min-h-[52px] w-full items-center gap-3.5 border-t border-line-divider py-2 text-left text-[14.5px] text-ink-900"
            :data-test="`clinic-type-${key}`"
            @click="toggleClinicType(key)"
          >
            <span
              aria-hidden="true"
              class="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px]"
              :class="clinicTypes.includes(key) ? 'bg-ink-900 text-surface' : 'border-[1.5px] border-line-control'"
            >
              <svg v-if="clinicTypes.includes(key)" viewBox="0 0 24 24" fill="none" class="h-3 w-3">
                <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </span>
            <span class="flex-1">{{ t(CLINIC_TYPE_PROFILES[key].label.en, CLINIC_TYPE_PROFILES[key].label.es) }}</span>
          </button>
        </div>

        <div v-if="typeError" role="alert" class="text-[12.5px] leading-[1.45] text-danger-text" data-cy="onboarding-type-error">
          <p>{{ typeError }}</p>
          <p v-if="errorDetail" class="mt-1 text-ink-muted">{{ t('Details:', 'Detalle:') }} {{ errorDetail }}</p>
        </div>

        <div class="mt-1 flex items-center gap-3">
          <OnboardingBackLink :disabled="savingType" @click="step = 'form'">{{ t('Back', 'Atrás') }}</OnboardingBackLink>
          <span class="flex-1" />
          <OnboardingPrimaryButton
            class="!w-auto px-6"
            type="button"
            data-test="type-continue"
            :loading="savingType"
            :loading-label="t('Saving…', 'Guardando…')"
            @click="saveClinicType"
          >
            {{ t('Continue', 'Continuar') }}
          </OnboardingPrimaryButton>
        </div>
      </div>

      <!-- Step 4: opening hours -->
      <div v-else-if="step === 'hours'" class="mt-6 flex flex-col gap-4 lg:mt-7" data-cy="onboarding-hours">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-ink-muted" data-cy="onboarding-timezone">
          <span>
            {{ t('Times in', 'Horas de') }}
            <span class="text-ink-900" data-cy="onboarding-timezone-label">{{ zoneLabel }}</span>
          </span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            class="text-ink-900 underline decoration-line-control underline-offset-2 hover:decoration-ink-900"
            data-cy="onboarding-timezone-change"
            :aria-expanded="zonePickerOpen"
            @click="zonePickerOpen = !zonePickerOpen"
          >
            {{ zonePickerOpen ? t('Done', 'Listo') : t('Change', 'Cambiar') }}
          </button>
        </div>
        <SettingsTimeZonePicker v-if="zonePickerOpen" v-model="timezone" />

        <SettingsClinicHoursEditor v-model="hours" :problems="hoursProblemsByDay" />

        <p v-if="hoursError" role="alert" class="text-[12.5px] font-normal leading-[1.45] text-danger-text" data-cy="onboarding-hours-error">
          {{ hoursError }}
        </p>

        <p class="text-[12.5px] leading-[1.5] text-ink-muted">
          {{ t('Holidays, each practitioner’s hours and other clinics, later in Settings.', 'Festivos, horarios de cada profesional y otras clínicas, más tarde en Ajustes.') }}
        </p>

        <div class="mt-1 flex flex-wrap items-center gap-3">
          <OnboardingBackLink :disabled="!!savingHours" @click="step = 'type'">{{ t('Back', 'Atrás') }}</OnboardingBackLink>
          <span class="flex-1" />
          <button
            type="button"
            class="h-11 px-2 text-[14.5px] text-ink-muted hover:text-ink-900 disabled:cursor-wait lg:h-10"
            data-test="hours-later"
            :disabled="!!savingHours"
            @click="hoursLater"
          >
            {{ savingHours === 'later' ? t('Saving…', 'Guardando…') : t('Set up later', 'Configurar más tarde') }}
          </button>
          <OnboardingPrimaryButton
            class="!w-auto px-6"
            type="button"
            data-test="hours-continue"
            :loading="savingHours === 'save'"
            :loading-label="t('Saving…', 'Guardando…')"
            @click="saveHours"
          >
            {{ t('Continue', 'Continuar') }}
          </OnboardingPrimaryButton>
        </div>
      </div>

      <!-- Step 5: the team -->
      <div v-else-if="step === 'team'" class="mt-6 flex flex-col gap-4 lg:mt-7" data-cy="onboarding-team">
        <ul class="divide-y divide-line-divider border-y border-line-divider">
          <li class="flex items-center gap-3 py-3">
            <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-[12px] font-semibold text-ink-900">{{ initialsOf(ownerName) }}</span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[14px] text-ink-900">
                {{ ownerName }} <span class="text-ink-muted">· {{ t('you', 'tú') }}</span>
              </span>
              <span class="block truncate text-[12.5px] text-ink-muted">{{ user?.email }}</span>
            </span>
            <label class="flex shrink-0 items-center gap-2 text-[13px] text-ink-700">
              {{ t('I see patients too', 'Yo también atiendo') }}
              <UiSwitch v-model="ownerTreats" tone="ink" data-test="owner-treats" />
            </label>
          </li>
          <li v-for="(c, i) in colleagues" :key="`${c.name}-${i}`" class="flex items-center gap-3 py-3" data-cy="onboarding-colleague">
            <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-[12px] font-semibold text-ink-900">{{ initialsOf(c.name) }}</span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[14px] text-ink-900">{{ c.name }}</span>
              <span class="block truncate text-[12.5px] text-ink-muted">
                {{ c.email || t('No email: invite them when you like, from Settings › Team', 'Sin correo: los invitas cuando quieras, desde Ajustes › Equipo') }}
              </span>
            </span>
            <button type="button" class="shrink-0 text-[13px] text-ink-muted hover:text-ink-900" @click="removeColleague(i)">
              {{ t('Remove', 'Quitar') }}
            </button>
          </li>
        </ul>

        <form class="flex flex-col gap-2" novalidate @submit.prevent="addColleague">
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <OnboardingTextInput id="colleague-name" v-model="newName" autocomplete="off" :placeholder="t('Name', 'Nombre')" :invalid="!!newError && !newName.trim()" />
            <OnboardingTextInput id="colleague-email" v-model="newEmail" type="email" autocomplete="off" :placeholder="t('Email (optional)', 'Correo (opcional)')" :invalid="!!newError && !!newName.trim()" />
            <!-- ui-primitives-ok: as tall as the two fields on its row -->
            <button type="submit" class="h-11 rounded-ctl border border-line-control px-4 text-[14px] text-ink-900 hover:bg-surface-subtle lg:h-[38px]" data-test="colleague-add">
              {{ t('Add', 'Añadir') }}
            </button>
          </div>
          <p v-if="newError" role="alert" class="text-[12.5px] text-danger-text">{{ newError }}</p>
        </form>

        <p class="text-[12.5px] leading-[1.5] text-ink-muted">
          {{
            t(
              'Those with an email get the invitation when you continue. Coming from other software? When you import, you match its practitioners to your team.',
              'Quien tenga correo recibe la invitación al continuar. ¿Vienes de otro programa? Al importar, emparejas sus profesionales con tu equipo.',
            )
          }}
        </p>

        <div v-if="teamError" role="alert" class="text-[12.5px] leading-[1.45] text-danger-text">
          <p>{{ teamError }}</p>
          <p v-if="errorDetail" class="mt-1 text-ink-muted">{{ t('Details:', 'Detalle:') }} {{ errorDetail }}</p>
        </div>

        <div class="mt-1 flex items-center gap-3">
          <OnboardingBackLink :disabled="savingTeam" @click="step = 'hours'">{{ t('Back', 'Atrás') }}</OnboardingBackLink>
          <span class="flex-1" />
          <OnboardingPrimaryButton
            class="!w-auto px-6"
            type="button"
            data-test="team-continue"
            :loading="savingTeam"
            :loading-label="t('Saving…', 'Guardando…')"
            @click="saveTeam"
          >
            {{ t('Continue', 'Continuar') }}
          </OnboardingPrimaryButton>
        </div>
      </div>

      <!-- Step 6: done -->
      <div v-else class="mt-7 flex flex-col" data-cy="onboarding-launch">
        <p class="text-[15px] font-semibold text-ink-900">{{ t('Coming from other software?', '¿Vienes de otro programa?') }}</p>
        <p class="mt-1 text-[13.5px] text-ink-muted">{{ t('Bring your patients with their history.', 'Trae tus pacientes con su historial.') }}</p>
        <ul class="mt-3 divide-y divide-line-divider border-y border-line-divider">
          <li v-for="imp in IMPORTERS" :key="imp.key">
            <NuxtLink :to="imp.to" class="group flex items-center gap-3 py-3" :data-test="`launch-import-${imp.key}`">
              <span class="min-w-0 flex-1">
                <span class="block text-[14px] text-ink-900">{{ imp.title }}</span>
                <span class="block truncate text-[12.5px] text-ink-muted">{{ imp.body }}</span>
              </span>
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-4 w-4 shrink-0 text-ink-faint group-hover:text-ink-900">
                <path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </NuxtLink>
          </li>
        </ul>

        <OnboardingPrimaryButton class="mt-7" type="button" size="lg" data-test="launch-dashboard" @click="navigateTo('/dashboard')">
          {{ t('Go to the dashboard', 'Ir al panel') }}
        </OnboardingPrimaryButton>
        <p class="mt-3 text-center text-[12.5px] text-ink-muted">
          <button
            type="button"
            class="text-ink-900 underline decoration-line-controlHover underline-offset-[3px] hover:decoration-ink-900 disabled:cursor-wait disabled:text-ink-muted"
            data-test="launch-sample-data"
            :disabled="loadingSample"
            @click="trySampleData"
          >
            {{ loadingSample ? t('Loading sample data…', 'Cargando datos de ejemplo…') : t('Try it with sample data', 'Probar con datos de ejemplo') }}
          </button>
          <span class="px-1.5 text-line-control" aria-hidden="true">|</span>
          {{ t('Need a hand?', '¿Ayuda?') }}
          <a href="mailto:hola@quiroflow.com" class="text-ink-900 hover:underline">hola@quiroflow.com</a>
        </p>
        <p v-if="sampleError" role="alert" class="mt-2 text-center text-[12.5px] text-danger-text">{{ sampleError }}</p>
      </div>
    </template>

    <template #preview>
      <OnboardingPreviewPractice v-if="step === 'form'" :practice="clinicName" />
      <OnboardingPreviewClinicType v-else-if="step === 'type'" :picked="clinicTypes" />
      <OnboardingPreviewCalendar
        v-else-if="step === 'hours'"
        :eyebrow="t('What your patients will see', 'Lo que verán tus pacientes')"
        :title="t('They only book when you are open', 'Solo reservan cuando abres')"
      />
      <OnboardingPreviewTeam v-else-if="step === 'team'" :names="practitionerColumns" />
      <div v-else class="absolute inset-0 flex flex-col items-center justify-center gap-6 px-10">
        <svg viewBox="0 0 96 96" fill="none" aria-hidden="true" class="h-24 w-24 text-ink-900">
          <circle cx="48" cy="48" r="46" stroke="currentColor" stroke-opacity="0.12" stroke-width="1.5" />
          <circle cx="48" cy="48" r="30" fill="currentColor" />
          <path d="M36.5 48.5L44.5 56.5L60 40.5" class="text-surface" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <h2 class="text-center text-[22px] font-semibold tracking-tightTitle text-ink-900">
          {{ firstName ? t(`Welcome, ${firstName}`, `Te damos la bienvenida, ${firstName}`) : t('Welcome', 'Te damos la bienvenida') }}
        </h2>
      </div>
    </template>
  </OnboardingLayout>
</template>
