<script setup lang="ts">
import { leadPhoneAsContactNumber, phoneMatches, whatsappDigits } from '~/utils/phone'
import { searchNameFilter } from '~/utils/searchText'

// Beside a thread from a number no patient has: attach it to one. Linking
// (link_inbox_conversation) moves every message from this number onto the
// patient, so it becomes their one thread rather than a second one beside it.
const props = defineProps<{ phoneNumber: string }>()
const emit = defineEmits<{ linked: [patientId: string] }>()
const supabase = useSupabaseClient()
const createPatient = useCreatePatient()
const store = useAccountStore()
const { scope } = usePermission()
const t = useT()
const { showToast } = useToast()

interface Candidate {
  id: string
  first_name: string
  last_name: string | null
}
const suggestions = ref<Candidate[]>([])
const query = ref('')
const results = ref<Candidate[]>([])
const busy = ref(false)

// Patients with the same number stored in another format (+34 or not,
// spaces): matched on the last nine digits.
onMounted(async () => {
  const digits = props.phoneNumber.replace(/\D/g, '').slice(-9)
  if (digits.length < 6) return
  const { data } = await supabase.from('patient_contact_numbers').select('patient_id, patients(id, first_name, last_name)').ilike('number', `%${digits}%`).limit(3)
  suggestions.value = ((data ?? []) as any[]).map((r) => r.patients).filter(Boolean)
})

let timer: ReturnType<typeof setTimeout> | undefined
watch(query, (q) => {
  clearTimeout(timer)
  if (!q.trim()) {
    results.value = []
    return
  }
  timer = setTimeout(async () => {
    const { data } = await supabase.from('patients').select('id, first_name, last_name').or(searchNameFilter(q.trim())).order('first_name').limit(8)
    results.value = data ?? []
  }, 250)
})

// The number as a patient stores it: local part plus country. What the
// thread holds is Meta's international digits with no "+" ("34612345678"),
// and reading that as a local number -- which splitDialPrefix does with
// anything not starting with "+" -- stored "34612345678" under Spain, which
// every later send turned into 3434612345678. The same reading a converted
// lead's phone gets, because it is the same shape of number.
function numberToStore() {
  return leadPhoneAsContactNumber(props.phoneNumber, store.defaultPhoneCountry)
}

// Linking moves the messages, but it is the patient's numbers that the next
// inbound message is matched against. Without adding this one, the patient's
// very next WhatsApp arrived as a stranger again -- a new lead, or a new
// "number without a patient" -- straight after somebody had said who it was.
async function rememberNumberOn(patientId: string): Promise<boolean> {
  const contact = numberToStore()
  if (!contact || !store.accountId) return false
  const digits = whatsappDigits(props.phoneNumber)
  const { data: existing } = await supabase.from('patient_contact_numbers').select('number, country_code').eq('patient_id', patientId)
  if ((existing ?? []).some((n) => phoneMatches(n.number, n.country_code, digits))) return true
  const { error } = await supabase
    .from('patient_contact_numbers')
    .insert({ account_id: store.accountId, patient_id: patientId, country_code: contact.countryCode, number: contact.number, is_whatsapp: true })
  return !error
}

async function link(patientId: string) {
  busy.value = true
  const { error } = await supabase.rpc('link_inbox_conversation', { p_phone_number: props.phoneNumber, p_patient_id: patientId })
  if (error) {
    busy.value = false
    showToast(`${t("Couldn't link the conversation to this patient.", 'No se ha podido vincular la conversación a este paciente.')} ${t('Details:', 'Detalle:')} ${error.message}`, 'error')
    return
  }
  const remembered = await rememberNumberOn(patientId)
  busy.value = false
  if (remembered) {
    showToast(t('Linked. The conversation is now on the patient.', 'Vinculado. La conversación ya está en su ficha.'))
  } else {
    showToast(
      t(
        "Linked, but the number couldn't be saved on the patient. Add it on their record, or their next message will arrive from an unknown number again.",
        'Vinculado, pero no se ha podido guardar el número en el paciente. Añádelo en su ficha o su próximo mensaje volverá a llegar como un número desconocido.',
      ),
      'error',
    )
  }
  emit('linked', patientId)
}

// A new patient with just a name and this number, then linked.
const creating = ref(false)
const firstName = ref('')
const lastName = ref('')
async function createAndLink() {
  if (!firstName.value.trim() || !store.accountId) return
  busy.value = true
  // The number goes in with the patient, in one transaction, so a refused
  // number leaves no patient behind.
  const contact = numberToStore()
  const { id, error } = await createPatient(
    {
      account_id: store.accountId,
      clinic_id: store.currentClinicId,
      first_name: firstName.value.trim(),
      last_name: lastName.value.trim() || null,
      // Someone who sees only their own patients could not see (or file a
      // number against) a patient who is nobody's -- as on the Patients page.
      default_practitioner_id: scope('patients_scope') === 'own' ? (store.teamMember?.id ?? null) : null,
    },
    { phone: contact ? { ...contact, isWhatsapp: true } : null },
  )
  if (error) {
    busy.value = false
    showToast(`${t("Couldn't create the patient.", 'No se ha podido crear el paciente.')} ${t('Details:', 'Detalle:')} ${error.message}`, 'error')
    return
  }
  // link() moves the conversation; the number is already on the patient, so
  // it finds it there and adds nothing.
  await link(id)
}
</script>

<template>
  <aside :aria-label="t('Number without a patient', 'Número sin paciente')" class="w-[280px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-line bg-surface px-[22px] py-[18px] 2xl:w-[320px]" data-cy="inbox-unknown-panel">
    <div class="flex flex-col gap-1">
      <strong class="text-[15px] font-semibold text-ink-900">{{ t('Number without a patient', 'Número sin paciente') }}</strong>
      <span class="text-[13.5px] leading-snug text-ink-500">{{ t(`${phoneNumber} matches no patient. Link it and the conversation moves to their record, with everything written so far.`, `${phoneNumber} no coincide con ningún paciente. Vincúlalo y la conversación pasa a su ficha, con todo lo escrito hasta ahora.`) }}</span>
    </div>
    <div v-if="suggestions.length" class="flex flex-col gap-1 border-t border-line-row pt-3">
      <span class="text-[12px] text-ink-muted">{{ t('Maybe it is', 'Quizá es') }}</span>
      <button v-for="c in suggestions" :key="c.id" type="button" data-cy="unknown-suggestion" class="flex min-h-9 touch:min-h-11 items-center gap-2 rounded-ctlSm px-2 text-left text-[14px] text-ink-900 hover:bg-surface-subtle disabled:opacity-60" :disabled="busy" @click="link(c.id)">
        <span class="flex-1 font-normal">{{ c.first_name }} {{ c.last_name ?? '' }}</span>
        <span class="text-[13px] font-normal text-ink-900 underline decoration-line-controlHover underline-offset-[3px]">{{ t('Link', 'Vincular') }}</span>
      </button>
    </div>
    <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
      {{ t('Link to a patient', 'Vincular a un paciente') }}
      <input
        v-model="query"
        type="search"
        autocomplete="off"
        name="search"
        data-1p-ignore
        data-lpignore="true"
        data-cy="unknown-search"
        :placeholder="t('Name or surname', 'Nombre o apellidos')"
        class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] font-normal text-ink-900 focus:border-ink-500 focus:outline-none"
      />
    </label>
    <div v-if="results.length" class="flex flex-col border-y border-line-row py-1">
      <button v-for="c in results" :key="c.id" type="button" data-cy="unknown-result" class="flex min-h-9 touch:min-h-11 items-center gap-2 rounded-ctlSm px-2.5 text-left text-[14px] text-ink-900 hover:bg-surface-subtle disabled:opacity-60" :disabled="busy" @click="link(c.id)">
        <span class="flex-1">{{ c.first_name }} {{ c.last_name ?? '' }}</span>
        <span class="text-[13px] font-normal text-ink-900 underline decoration-line-controlHover underline-offset-[3px]">{{ t('Link', 'Vincular') }}</span>
      </button>
    </div>
    <button v-if="!creating" type="button" data-cy="unknown-create" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface text-[14px] font-normal text-ink-700 hover:bg-surface-subtle" @click="creating = true">
      {{ t('Create patient with this number', 'Crear paciente con este número') }}
    </button>
    <form v-else class="flex flex-col gap-2.5 border-t border-line-row pt-3" @submit.prevent="createAndLink">
      <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
        {{ t('First name', 'Nombre') }}
        <input v-model="firstName" data-cy="unknown-first-name" type="text" required class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] font-normal text-ink-900 focus:border-ink-500 focus:outline-none" />
      </label>
      <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
        {{ t('Surname', 'Apellidos') }}
        <input v-model="lastName" data-cy="unknown-last-name" type="text" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] font-normal text-ink-900 focus:border-ink-500 focus:outline-none" />
      </label>
      <div class="flex gap-2">
        <button type="button" class="h-9 touch:h-11 flex-1 rounded-ctl border border-line-control bg-surface text-[14px] font-normal text-ink-700" @click="creating = false">{{ t('Cancel', 'Cancelar') }}</button>
        <button type="submit" data-cy="unknown-create-submit" class="h-9 touch:h-11 flex-1 rounded-ctl bg-brand text-[14px] font-semibold text-surface disabled:opacity-60" :disabled="busy || !firstName.trim()">{{ t('Create and link', 'Crear y vincular') }}</button>
      </div>
    </form>
  </aside>
</template>
