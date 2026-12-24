<script setup lang="ts">
import { leadPhoneAsContactNumber, phoneMatches, whatsappDigits } from '../../utils/phone'
import { withServerDetail } from '../../utils/serverMessage'

// Signing someone up from their conversation, so they can be booked without
// leaving the Inbox: a Growth lead (converted through the same endpoint as
// Growth > Leads, duplicate check and all) or a WhatsApp number no patient
// has (a patient made with that number, then the thread linked to them, as
// InboxUnknownPanel / InboxLinkSheet do). Both the web Inbox and the staff
// app open it -- from "Crear paciente" in the header, or from "Reservar" on
// someone who is not a patient yet, which books them straight after.
//
// Somebody who may already be a patient (their number or email on a record)
// is shown first and linked rather than duplicated: a second record splits
// their history and their balance, and someone has to merge it back by hand.
const props = defineProps<{
  leadId: string | null
  phoneNumber: string | null
  /** The name the conversation shows (the lead's, or the WhatsApp profile's). */
  name: string
  /** 'book': "Reservar" was pressed, so booking follows the sign-up. */
  intent: 'book' | 'create'
  accountId: string
  clinicId: string | null
  teamMemberId: string | null
  /** The member sees only their own patients, so the new one is made theirs. */
  ownScope: boolean
}>()
const emit = defineEmits<{ done: [patientId: string, book: boolean]; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const createPatient = useCreatePatient()
const authedFetch = useAuthedFetch()

interface Candidate { id: string; name: string; reason: string }

// A WhatsApp profile name is often just the number, or an emoji: only words
// are offered as a name.
function splitName(full: string) {
  const clean = full.trim()
  if (!/\p{L}/u.test(clean)) return { first: '', last: '' }
  const [first, ...rest] = clean.split(/\s+/)
  return { first: first ?? '', last: rest.join(' ') }
}
const initial = splitName(props.name)
const firstName = ref(initial.first)
const lastName = ref(initial.last)
const email = ref('')
const phone = ref(props.phoneNumber ?? '')
const candidates = ref<Candidate[]>([])
const busy = ref(false)
const error = ref('')
const defaultCountry = ref('ES')
/** Set while a possible duplicate is being decided: whether to book after. */
const pendingBook = ref<boolean | null>(null)

onMounted(async () => {
  if (props.leadId) {
    const { data } = await supabase.from('leads').select('full_name, email, phone').eq('id', props.leadId).maybeSingle()
    const lead = data as { full_name: string | null; email: string | null; phone: string | null } | null
    if (lead) {
      if (!firstName.value && lead.full_name) {
        const n = splitName(lead.full_name)
        firstName.value = n.first
        lastName.value = n.last
      }
      email.value = lead.email ?? ''
      phone.value = lead.phone ?? phone.value
    }
    return
  }
  checkNumber()
})

// Whether the number is already on a record. Signing up waits for it, and is
// refused when it cannot be read: going ahead is how a second record is made.
let checking: Promise<boolean> | null = null
function checkNumber(): Promise<boolean> {
  checking ??= readNumber().then((ok) => {
    if (!ok) checking = null
    return ok
  })
  return checking
}
async function readNumber(): Promise<boolean> {
  if (!props.phoneNumber) return true
  const digits = props.phoneNumber.replace(/\D/g, '').slice(-9)
  const [sugg, acct] = await Promise.all([
    digits.length >= 6 ? supabase.from('patient_contact_numbers').select('patients(id, first_name, last_name)').ilike('number', `%${digits}%`).limit(3) : Promise.resolve({ data: [], error: null }),
    supabase.from('accounts').select('default_phone_country').eq('id', props.accountId).maybeSingle(),
  ])
  if (sugg.error || acct.error) return false
  defaultCountry.value = (acct.data as { default_phone_country: string | null } | null)?.default_phone_country || 'ES'
  const found = ((sugg.data as unknown as { patients: { id: string; first_name: string; last_name: string | null } | null }[]) ?? []).map((r) => r.patients).filter(Boolean) as { id: string; first_name: string; last_name: string | null }[]
  candidates.value = found.map((p) => ({ id: p.id, name: fullNameOf(p), reason: t('Same phone number', 'Mismo número de teléfono') }))
  return true
}

interface ConvertResult { patientId: string }
async function convert(body: Record<string, unknown>): Promise<string | null> {
  try {
    const r = await authedFetch<ConvertResult>(`/api/growth/leads/${props.leadId}/convert`, { method: 'POST', body })
    return r.patientId
  } catch (e) {
    const found = e as { statusCode?: number; data?: { data?: { candidates?: Candidate[] } } }
    if (found.statusCode === 409 && found.data?.data?.candidates?.length) {
      candidates.value = found.data.data.candidates
      return null
    }
    error.value = withServerDetail(t("Couldn't sign them up.", 'No se ha podido dar de alta.'), e, t('Details:', 'Detalle:'))
    return null
  }
}

// The number goes on the patient as a patient stores it, or their next
// WhatsApp arrives as a stranger again (the same as InboxUnknownPanel).
async function rememberNumberOn(patientId: string) {
  if (!props.phoneNumber) return
  const contact = leadPhoneAsContactNumber(props.phoneNumber, defaultCountry.value)
  if (!contact) return
  const digits = whatsappDigits(props.phoneNumber)
  const { data: existing } = await supabase.from('patient_contact_numbers').select('number, country_code').eq('patient_id', patientId)
  if (((existing as { number: string; country_code: string }[] | null) ?? []).some((n) => phoneMatches(n.number, n.country_code, digits))) return
  await supabase.from('patient_contact_numbers').insert({ account_id: props.accountId, patient_id: patientId, country_code: contact.countryCode, number: contact.number, is_whatsapp: true } as never)
}
async function linkNumber(patientId: string): Promise<string | null> {
  const { error: e } = await supabase.rpc('link_inbox_conversation' as never, { p_phone_number: props.phoneNumber, p_patient_id: patientId } as never)
  if (e) {
    error.value = withServerDetail(t("Couldn't link the conversation.", 'No se ha podido vincular la conversación.'), e, t('Details:', 'Detalle:'))
    return null
  }
  await rememberNumberOn(patientId)
  return patientId
}
// The patient this sheet already made, when linking the thread to them then
// failed: trying again links that one instead of making another.
let made: string | null = null
async function createForNumber(): Promise<string | null> {
  if (made) return linkNumber(made)
  // The number goes in with the patient, in one transaction, so a refused
  // number leaves no patient behind; linkNumber then finds it already there.
  const contact = props.phoneNumber ? leadPhoneAsContactNumber(props.phoneNumber, defaultCountry.value) : null
  const { id, error: e } = await createPatient(
    {
      account_id: props.accountId,
      clinic_id: props.clinicId,
      first_name: firstName.value.trim(),
      last_name: lastName.value.trim() || null,
      email: email.value.trim() || null,
      default_practitioner_id: props.ownScope ? props.teamMemberId : null,
    },
    { phone: contact ? { ...contact, isWhatsapp: true } : null },
  )
  if (e) {
    error.value = withServerDetail(t("Couldn't create the patient.", 'No se ha podido crear el paciente.'), e, t('Details:', 'Detalle:'))
    return null
  }
  made = id
  return linkNumber(id)
}

const person = () => ({ firstName: firstName.value.trim(), lastName: lastName.value.trim() || null, email: email.value.trim() || null })
async function run(step: () => Promise<string | null>, book: boolean) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  let id: string | null = null
  try {
    id = await step()
  } catch (e) {
    error.value = withServerDetail(t("Couldn't sign them up.", 'No se ha podido dar de alta.'), e, t('Details:', 'Detalle:'))
  } finally {
    busy.value = false
  }
  if (id) emit('done', id, book)
  else if (candidates.value.length && props.leadId) pendingBook.value = book
}
async function submit(book: boolean) {
  if (busy.value || !firstName.value.trim()) return
  if (!props.leadId) {
    busy.value = true
    error.value = ''
    const known = await checkNumber().catch(() => false)
    busy.value = false
    if (!known) {
      error.value = t("Couldn't check whether they are already a patient. Try again.", 'No se ha podido comprobar si ya es paciente. Inténtalo de nuevo.')
      return
    }
  }
  // A number already on a record: asked first, as a lead's 409 asks.
  if (!props.leadId && candidates.value.length && pendingBook.value === null) {
    pendingBook.value = book
    return
  }
  run(() => (props.leadId ? convert({ ...person() }) : createForNumber()), book)
}
function linkTo(patientId: string) {
  run(() => (props.leadId ? convert({ linkPatientId: patientId }) : linkNumber(patientId)), pendingBook.value ?? props.intent === 'book')
}
function createAnyway() {
  run(() => (props.leadId ? convert({ ...person(), createAnyway: true }) : createForNumber()), pendingBook.value ?? props.intent === 'book')
}

// Anything typed keeps a stray click outside from closing it.
const typed = ref(false)
const formId = useId()

const field = 'h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[16px] text-ink-900 focus:border-brand focus:outline-none md:text-[14px]'
const label = 'flex flex-col gap-1 text-[12.5px] text-ink-muted'
</script>

<template>
  <UiModal
    size="sm"
    :title="intent === 'book' ? t(`Book ${firstName || name}`, `Reservar a ${firstName || name}`) : t('Sign up as a patient', 'Dar de alta como paciente')"
    :busy="busy"
    :keep-on-backdrop="typed"
    cy="inbox-signup"
    @close="emit('close')"
  >
    <form :id="formId" class="flex flex-col gap-3.5" @input="typed = true" @submit.prevent="submit(intent === 'book')">
      <p v-if="intent === 'book'" class="-mb-2.5 text-[12.5px] text-ink-muted">{{ t('Step 1 of 2 · Record', 'Paso 1 de 2 · Ficha') }}</p>
      <p class="text-[14px] leading-[1.45] text-ink-700">
        {{ intent === 'book'
          ? t('Not a patient yet. They are signed up with these details, then you pick the time as on any record.', 'Aún no es paciente. Se le da de alta con estos datos y después eliges la hora, como en cualquier ficha.')
          : t('A record is made with these details, and the conversation moves to it.', 'Se crea su ficha con estos datos y la conversación pasa a ella.') }}
      </p>

      <!-- Someone who may already be a patient: linking keeps one record. -->
      <div v-if="candidates.length && pendingBook !== null" class="flex flex-col gap-1.5 rounded-card border border-line p-3" data-cy="inbox-signup-duplicates">
        <p class="text-[13.5px] font-semibold text-ink-900">{{ t('This person may already be a patient', 'Puede que esta persona ya sea paciente') }}</p>
        <p class="text-[12.5px] leading-snug text-ink-muted">{{ t('Linking keeps one record. Creating a second one splits their history and balance.', 'Vincular mantiene una sola ficha. Crear una segunda divide su historial y su saldo.') }}</p>
        <button
          v-for="c in candidates"
          :key="c.id"
          type="button"
          class="flex min-h-11 items-center justify-between gap-2 rounded-ctl border border-line-control px-3 text-left hover:bg-surface-subtle disabled:opacity-60"
          :disabled="busy"
          data-cy="inbox-signup-link"
          @click="linkTo(c.id)"
        >
          <span class="flex min-w-0 flex-col">
            <span class="truncate text-[14px] text-ink-900 pii">{{ c.name }}</span>
            <span class="text-[12px] text-ink-muted">{{ c.reason }}</span>
          </span>
          <span class="shrink-0 text-[13px] text-brand-text">{{ t('Link', 'Vincular') }}</span>
        </button>
        <button type="button" class="mt-1 min-h-11 self-start text-[13px] text-ink-700 underline underline-offset-[3px] disabled:opacity-60" :disabled="busy" data-cy="inbox-signup-create-anyway" @click="createAnyway">
          {{ t('Create a new record anyway', 'Crear una ficha nueva igualmente') }}
        </button>
      </div>

      <template v-else>
        <div class="grid grid-cols-2 gap-2.5">
          <label :class="label">{{ t('First name', 'Nombre') }}<input v-model="firstName" :class="field" autocomplete="off" required :data-autofocus="initial.first ? undefined : ''" data-cy="inbox-signup-first" /></label>
          <label :class="label">{{ t('Last name', 'Apellidos') }}<input v-model="lastName" :class="field" autocomplete="off" data-cy="inbox-signup-last" /></label>
        </div>
        <div v-if="phone" :class="label">{{ t('Phone', 'Teléfono') }}<span class="flex h-11 items-center rounded-ctl bg-surface-subtle px-3 text-[15px] tabular-nums text-ink-700">{{ phone }}</span></div>
        <label :class="label">{{ t('Email (optional)', 'Email (opcional)') }}<input v-model="email" type="email" :class="field" autocomplete="off" data-cy="inbox-signup-email" /></label>
      </template>

      <p v-if="error" role="alert" class="text-[13px] text-danger-text" data-cy="inbox-signup-error">{{ error }}</p>
    </form>
    <template #footer>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <template v-if="pendingBook === null">
        <UiBtn v-if="intent === 'create'" :disabled="busy || !firstName.trim()" data-cy="inbox-signup-and-book" @click="submit(true)">{{ t('Sign up and book a visit', 'Dar de alta y reservar cita') }}</UiBtn>
        <UiBtn type="submit" :form="formId" variant="primary" :loading="busy" :disabled="!firstName.trim()" data-cy="inbox-signup-submit">
          {{ busy ? t('Saving…', 'Guardando…') : intent === 'book' ? t('Sign up and pick a time', 'Dar de alta y elegir hora') : t('Sign up', 'Dar de alta') }}
        </UiBtn>
      </template>
    </template>
  </UiModal>
</template>
