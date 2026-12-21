<script setup lang="ts">
// "Editar" on a patient's record: the person's details (name, date of birth,
// DNI/NIE, address, emergency contact, language...), phone numbers, email,
// the clinical summary, red and yellow flags, the sticky note. It used to
// stop at the numbers and the email, so a misspelt name could only be fixed
// on the web. What stays on the web is what needs a picker or a policy:
// tutor, referrer, tags, clinic, practitioner, status and channels.
//
// The same columns the web writes (DetailsDialog, FlagsPanel,
// StickyNotePanel, ContactNumbersEditor), with the same rules:
// - a typed DNI/NIE with a wrong check letter is refused, anything else that
//   is not Spanish is kept and flagged (checkSpanishTaxId), and a valid one
//   is stored the way the AEAT reads it;
// - a number is checked (usePhoneValidation) before anything is written, a
//   typed "+44…" winning over the country (splitDialPrefix); a stored number
//   nobody touched is never re-checked, as on the web;
// - the patient update is read back: without patients_edit RLS updates
//   nothing rather than failing, and the note used to read as saved and be
//   gone on reload (StickyNotePanel);
// - only fields that changed are sent.
import { splitDialPrefix, formatPhoneDisplay } from '../../utils/phone'

const props = defineProps<{
  patientId: string
  patient: { email: string | null; red_flags: string | null; yellow_flags: string | null; sticky_note: string | null; chief_complaint?: string | null; diagnosis?: string | null; goals?: string | null }
}>()
const emit = defineEmits<{ saved: []; close: [] }>()

const supabase = useSupabaseClient()
const t = useT()
const { phoneProblem } = usePhoneValidation()
const { context } = usePractitionerContext()

interface Row { id: string | null; number: string; country_code: string; is_whatsapp: boolean; original: { number: string; country_code: string; is_whatsapp: boolean } | null; removed: boolean }
const rows = ref<Row[]>([])
const loading = ref(true)
const loadError = ref('')
const detailsError = ref('')
const defaultCountry = ref('ES')

// The administrative columns are read here rather than widened into the
// record page's own select: only this sheet needs them. Until they have
// loaded nothing can be saved, since "unchanged" is measured against them.
const DETAIL_COLUMNS = 'first_name, last_name, preferred_name, date_of_birth, national_id, email, address, postal_code, city, country, occupation, emergency_contact, preferred_language, do_not_contact'
interface Details {
  first_name: string
  last_name: string | null
  preferred_name: string | null
  date_of_birth: string | null
  national_id: string | null
  email: string | null
  address: string | null
  postal_code: string | null
  city: string | null
  country: string | null
  occupation: string | null
  emergency_contact: string | null
  preferred_language: string
  do_not_contact: boolean
}
const TEXT_FIELDS = ['first_name', 'last_name', 'preferred_name', 'date_of_birth', 'national_id', 'email', 'address', 'postal_code', 'city', 'country', 'occupation', 'emergency_contact'] as const
type TextField = (typeof TEXT_FIELDS)[number]
const stored = ref<Details | null>(null)
const form = reactive<Record<TextField, string>>(Object.fromEntries(TEXT_FIELDS.map((k) => [k, ''])) as Record<TextField, string>)
const preferredLanguage = ref('es')
const doNotContact = ref(false)
// Kept as a ref of its own: the template and the checks read it by name.
const email = computed({ get: () => form.email, set: (v: string) => (form.email = v) })

const typedAge = computed(() => patientAge(form.date_of_birth))
const birthDateCheck = computed(() => birthDateToCheck(form.date_of_birth))
const ageText = (age: number) => t(`${age} years old`, `${age} años`)

const nationalIdCheck = computed(() => checkSpanishTaxId(form.national_id))
const nationalIdUnchanged = computed(() => form.national_id.trim() === (stored.value?.national_id ?? '').trim())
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
const redFlags = ref(props.patient.red_flags ?? '')
const yellowFlags = ref(props.patient.yellow_flags ?? '')
const stickyNote = ref(props.patient.sticky_note ?? '')
const chiefComplaint = ref(props.patient.chief_complaint ?? '')
const diagnosis = ref(props.patient.diagnosis ?? '')
const goals = ref(props.patient.goals ?? '')
const saving = ref(false)
const error = ref('')
const rowErrors = ref<Record<number, string>>({})

onMounted(async () => {
  const [details, nums, acct] = await Promise.all([
    supabase.from('patients').select(DETAIL_COLUMNS).eq('id', props.patientId).maybeSingle(),
    supabase.from('patient_contact_numbers').select('id, number, country_code, is_whatsapp').eq('patient_id', props.patientId).order('created_at'),
    context.value ? supabase.from('accounts').select('default_phone_country').eq('id', context.value.accountId).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const d = details.data as Details | null
  if (details.error || !d) detailsError.value = t("Could not load the patient's details.", 'No se han podido cargar los datos del paciente.')
  else {
    stored.value = d
    for (const k of TEXT_FIELDS) form[k] = d[k] ?? ''
    preferredLanguage.value = d.preferred_language
    doNotContact.value = d.do_not_contact
  }
  if (nums.error) loadError.value = t('Could not load the phone numbers.', 'No se han podido cargar los teléfonos.')
  defaultCountry.value = (acct.data as { default_phone_country: string | null } | null)?.default_phone_country || 'ES'
  rows.value = ((nums.data as { id: string; number: string; country_code: string; is_whatsapp: boolean }[] | null) ?? []).map((n) => ({
    ...n,
    // Shown the way the record shows it; compared against that on save.
    number: formatPhoneDisplay(n.number, n.country_code),
    original: { number: formatPhoneDisplay(n.number, n.country_code), country_code: n.country_code, is_whatsapp: n.is_whatsapp },
    removed: false,
  }))
  loading.value = false
})

function addRow() {
  rows.value.push({ id: null, number: '', country_code: defaultCountry.value, is_whatsapp: rows.value.every((r) => r.removed || !r.is_whatsapp), original: null, removed: false })
}
function removeRow(i: number) {
  const r = rows.value[i]
  if (r.id) r.removed = !r.removed
  else rows.value.splice(i, 1)
}

const emailProblem = computed(() => (email.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()) ? t('That email does not look right.', 'Ese correo no parece correcto.') : ''))
const numberChanged = (r: Row) => !r.original || r.number.trim() !== r.original.number
const rowChanged = (r: Row) => !r.original || numberChanged(r) || r.is_whatsapp !== r.original.is_whatsapp

async function save() {
  if (saving.value || !context.value || !stored.value) return
  error.value = ''
  rowErrors.value = {}
  if (!form.first_name.trim()) {
    error.value = t('The first name cannot be empty.', 'El nombre no puede quedar vacío.')
    return
  }
  if (emailProblem.value) {
    error.value = emailProblem.value
    return
  }
  // Refused only when it was typed now: a stored ID that fails the check is
  // flagged, not allowed to block saving an unrelated field (as on the web).
  if (nationalIdCheck.value.kind === 'invalid' && !nationalIdUnchanged.value) {
    error.value = nationalIdMessage.value
    return
  }
  // Every number first, so nothing is half-saved over one typo.
  const problems: Record<number, string> = {}
  rows.value.forEach((r, i) => {
    if (r.removed || !numberChanged(r)) return
    if (!r.number.trim()) {
      if (r.id) problems[i] = t('Empty: use ✕ to remove a number.', 'Vacío: usa ✕ para quitar un número.')
      return
    }
    const p = phoneProblem(r.number, r.country_code)
    if (p) problems[i] = p
  })
  if (Object.keys(problems).length) {
    rowErrors.value = problems
    return
  }

  saving.value = true
  const patch: Record<string, string | boolean | null> = {}
  const norm = (v: string) => v.trim() || null
  const was = stored.value
  for (const k of TEXT_FIELDS) {
    if (k === 'national_id') continue
    if (norm(form[k]) !== (was[k]?.trim() || null)) patch[k] = norm(form[k])
  }
  if (!nationalIdUnchanged.value) {
    // Stored in the form the AEAT reads: "12.345.678-z" becomes 12345678Z.
    patch.national_id = nationalIdCheck.value.kind === 'valid' ? nationalIdCheck.value.normalized : norm(form.national_id)
  }
  if (preferredLanguage.value !== was.preferred_language) patch.preferred_language = preferredLanguage.value
  if (doNotContact.value !== was.do_not_contact) patch.do_not_contact = doNotContact.value
  if (norm(redFlags.value) !== (props.patient.red_flags?.trim() || null)) patch.red_flags = norm(redFlags.value)
  if (norm(yellowFlags.value) !== (props.patient.yellow_flags?.trim() || null)) patch.yellow_flags = norm(yellowFlags.value)
  if (norm(stickyNote.value) !== (props.patient.sticky_note?.trim() || null)) patch.sticky_note = norm(stickyNote.value)
  // The clinical summary: the same three columns as the web's Clinical tab.
  if (norm(chiefComplaint.value) !== (props.patient.chief_complaint?.trim() || null)) patch.chief_complaint = norm(chiefComplaint.value)
  if (norm(diagnosis.value) !== (props.patient.diagnosis?.trim() || null)) patch.diagnosis = norm(diagnosis.value)
  if (norm(goals.value) !== (props.patient.goals?.trim() || null)) patch.goals = norm(goals.value)
  if (Object.keys(patch).length) {
    const { data, error: e } = await supabase.from('patients').update(patch as never).eq('id', props.patientId).select('id')
    if (e || !data?.length) {
      saving.value = false
      error.value = e?.message ?? t('Not saved: your role cannot edit this patient.', 'No se ha guardado: tu rol no puede editar este paciente.')
      return
    }
    // A number failing below keeps the sheet open: Save again must not take
    // these as changes still to send.
    stored.value = { ...was, ...patch } as Details
  }

  // Each row is marked as stored the moment its write succeeds, so Save
  // pressed again after a later row failed does not write it a second time
  // (a new number used to be inserted twice: nothing unique stops it).
  for (const r of rows.value) {
    let failed: { message: string } | null = null
    if (r.removed && r.id) {
      failed = (await supabase.from('patient_contact_numbers').delete().eq('id', r.id)).error
      if (!failed) r.id = null
    } else if (!r.removed && rowChanged(r) && r.number.trim()) {
      const { countryCode, number } = numberChanged(r) ? splitDialPrefix(r.number, r.country_code) : { countryCode: r.country_code, number: null }
      if (r.id) {
        const update: Record<string, unknown> = { is_whatsapp: r.is_whatsapp }
        if (number !== null) Object.assign(update, { number, country_code: countryCode })
        failed = (await supabase.from('patient_contact_numbers').update(update as never).eq('id', r.id)).error
      } else {
        const inserted = await supabase.from('patient_contact_numbers').insert({ account_id: context.value.accountId, patient_id: props.patientId, country_code: countryCode, number, is_whatsapp: r.is_whatsapp } as never).select('id').single()
        failed = inserted.error
        if (!failed) r.id = (inserted.data as { id: string }).id
      }
      if (!failed) r.original = { number: r.number.trim(), country_code: countryCode, is_whatsapp: r.is_whatsapp }
    }
    if (failed) {
      saving.value = false
      // What was already written stays written; the record reloads behind.
      error.value = t(`A phone number was not saved: ${failed.message}`, `Un teléfono no se ha guardado: ${failed.message}`)
      emit('saved')
      return
    }
  }
  saving.value = false
  emit('saved')
  emit('close')
}

const field = 'rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none'
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="edit-patient-sheet" v-backdrop-close="() => emit('close')">
    <form
      v-sheet-drag="() => emit('close')"
      class="flex max-h-[92%] w-full flex-col gap-3 overflow-y-auto rounded-t-[22px] bg-surface px-4 pt-2.5 shadow-popover md:max-w-[500px] md:rounded-[18px] md:pt-5"
      style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Edit patient', 'Editar paciente')"
      @submit.prevent="save"
    >
      <div class="mx-auto mb-0.5 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <p class="text-[17px] font-semibold text-ink-900">{{ t('Edit patient', 'Editar paciente') }}</p>

      <p class="mt-1 text-[14px] font-semibold text-ink-900">{{ t('Patient details', 'Datos del paciente') }}</p>
      <UiSkeleton v-if="loading" class="h-11 rounded-ctl" />
      <p v-else-if="detailsError" class="text-[13px] text-danger-text" data-cy="edit-details-error">{{ detailsError }}</p>
      <template v-else>
        <div class="grid grid-cols-2 gap-3">
          <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
            {{ t('First name', 'Nombre') }}
            <input v-model="form.first_name" type="text" autocomplete="off" autocapitalize="words" required class="h-11" :class="field" data-cy="edit-first-name" />
          </label>
          <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
            {{ t('Last name', 'Apellidos') }}
            <input v-model="form.last_name" type="text" autocomplete="off" autocapitalize="words" class="h-11" :class="field" data-cy="edit-last-name" />
          </label>
        </div>
        <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
          {{ t('Preferred name', 'Nombre preferido') }}
          <input v-model="form.preferred_name" type="text" autocomplete="off" class="h-11" :class="field" :placeholder="t('What they like to be called', 'Cómo le gusta que le llamen')" data-cy="edit-preferred-name" />
        </label>
        <div class="grid grid-cols-2 gap-3">
          <label class="flex min-w-0 flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
            {{ t('Date of birth', 'Fecha de nacimiento') }}
            <input v-model="form.date_of_birth" type="date" class="h-11 min-w-0" :class="field" data-cy="edit-date-of-birth" />
            <span v-if="birthDateCheck" class="text-[12px] text-warning-text">{{ birthDateCheck === 'future' ? t('This date is after today. Is the year right?', 'Esta fecha es posterior a hoy. ¿Es correcto el año?') : t('Less than a year old. Is the year right?', 'Tiene menos de un año. ¿Es correcto el año?') }}</span>
            <span v-else-if="typedAge !== null" class="text-[12px] text-ink-muted2">{{ ageText(typedAge) }}</span>
          </label>
          <label class="flex min-w-0 flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
            {{ t('National ID', 'DNI/NIE') }}
            <input v-model="form.national_id" type="text" autocomplete="off" autocapitalize="characters" class="h-11 min-w-0" :class="field" data-cy="edit-national-id" />
          </label>
        </div>
        <p v-if="nationalIdMessage" class="-mt-1 text-[12px]" :class="nationalIdCheck.kind === 'invalid' ? 'text-danger-text' : 'text-warning-text'" data-cy="edit-national-id-warning">{{ nationalIdMessage }}</p>
      </template>

      <p class="mt-2 text-[14px] font-semibold text-ink-900">{{ t('Contact details', 'Datos de contacto') }}</p>
      <div>
        <p class="text-[12.5px] font-normal text-ink-muted">{{ t('Phone numbers', 'Teléfonos') }}</p>
        <UiSkeleton v-if="loading" class="mt-1.5 h-11 rounded-ctl" />
        <p v-else-if="loadError" class="mt-1.5 text-[13px] text-danger-text">{{ loadError }}</p>
        <template v-else>
          <div v-for="(r, i) in rows" :key="r.id ?? `new-${i}`" class="mt-1.5" data-cy="edit-phone-row">
            <div class="flex items-center gap-2">
              <input
                v-model="r.number"
                type="tel"
                inputmode="tel"
                autocomplete="off"
                :disabled="r.removed"
                :placeholder="r.country_code === 'ES' ? '612 345 678' : ''"
                class="h-11 min-w-0 flex-1 disabled:opacity-40"
                :class="[field, r.removed ? 'line-through' : '']"
                :aria-label="t('Phone number', 'Teléfono')"
                data-cy="edit-phone"
              />
              <button type="button" role="switch" :aria-checked="r.is_whatsapp" :disabled="r.removed" class="flex h-11 shrink-0 items-center gap-1.5 rounded-ctl border px-2.5 text-[12.5px] font-normal disabled:opacity-40" :class="r.is_whatsapp ? 'border-success-border bg-success-bg text-success-text' : 'border-line-control text-ink-muted'" data-cy="edit-phone-whatsapp" @click="r.is_whatsapp = !r.is_whatsapp">
                WhatsApp
              </button>
              <button type="button" class="flex h-11 w-10 shrink-0 items-center justify-center rounded-ctl text-ink-muted" :aria-label="r.removed ? t('Keep this number', 'Mantener este número') : t('Remove this number', 'Quitar este número')" data-cy="edit-phone-remove" @click="removeRow(i)">
                <svg v-if="!r.removed" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                <span v-else class="text-[12px] font-normal text-brand-text">{{ t('Undo', 'Deshacer') }}</span>
              </button>
            </div>
            <p v-if="rowErrors[i]" class="mt-1 text-[12.5px] text-danger-text">{{ rowErrors[i] }}</p>
          </div>
          <button type="button" class="mt-1.5 flex h-10 items-center gap-1.5 text-[13.5px] font-normal text-brand-text" data-cy="edit-phone-add" @click="addRow">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            {{ t('Add a number', 'Añadir un número') }}
          </button>
        </template>
      </div>

      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('Email', 'Correo electrónico') }}
        <input v-model="email" type="email" inputmode="email" autocomplete="off" autocapitalize="off" :disabled="!stored" class="h-11 disabled:opacity-40" :class="field" data-cy="edit-email" />
      </label>

      <template v-if="stored">
        <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
          {{ t('Street address', 'Dirección') }}
          <input v-model="form.address" type="text" autocomplete="off" class="h-11" :class="field" data-cy="edit-address" />
        </label>
        <div class="grid grid-cols-[2fr_3fr] gap-3">
          <label class="flex min-w-0 flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
            {{ t('Postal code', 'Código postal') }}
            <input v-model="form.postal_code" type="text" inputmode="numeric" autocomplete="off" class="h-11 min-w-0" :class="field" data-cy="edit-postal-code" />
          </label>
          <label class="flex min-w-0 flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
            {{ t('City', 'Ciudad') }}
            <input v-model="form.city" type="text" autocomplete="off" class="h-11 min-w-0" :class="field" data-cy="edit-city" />
          </label>
        </div>
        <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
          {{ t('Country', 'País') }}
          <input v-model="form.country" type="text" autocomplete="off" class="h-11" :class="field" data-cy="edit-country" />
        </label>
        <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
          {{ t('Emergency contact', 'Contacto de emergencia') }}
          <input v-model="form.emergency_contact" type="text" autocomplete="off" class="h-11" :class="field" data-cy="edit-emergency-contact" />
        </label>
        <div class="grid grid-cols-2 gap-3">
          <label class="flex min-w-0 flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
            {{ t('Occupation', 'Profesión') }}
            <input v-model="form.occupation" type="text" autocomplete="off" class="h-11 min-w-0" :class="field" data-cy="edit-occupation" />
          </label>
          <label class="flex min-w-0 flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
            {{ t('Preferred language', 'Idioma preferido') }}
            <select v-model="preferredLanguage" class="h-11 min-w-0" :class="field" data-cy="edit-preferred-language">
              <option v-for="l in LANGUAGES" :key="l.code" :value="l.code">{{ l.label }}</option>
              <option v-if="!LANGUAGES.some((l) => l.code === preferredLanguage)" :value="preferredLanguage">{{ preferredLanguage }}</option>
            </select>
          </label>
        </div>
        <label class="flex items-center justify-between gap-3 py-1 text-[14px] text-ink-900">
          {{ t('Do not contact', 'No contactar') }}
          <input v-model="doNotContact" type="checkbox" class="h-5 w-5 shrink-0 accent-ink-900" data-cy="edit-do-not-contact" />
        </label>
      </template>

      <p class="mt-2 text-[14px] font-semibold text-ink-900">{{ t('Clinical summary', 'Resumen clínico') }}</p>

      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('Chief complaint', 'Motivo de consulta') }}
        <textarea v-model="chiefComplaint" rows="2" class="py-2 leading-snug" :class="field" data-cy="edit-chief-complaint" />
      </label>
      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('Working diagnosis', 'Diagnóstico de trabajo') }}
        <textarea v-model="diagnosis" rows="2" class="py-2 leading-snug" :class="field" data-cy="edit-diagnosis" />
      </label>
      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('Goals', 'Objetivos') }}
        <input v-model="goals" type="text" class="h-11" :class="field" :placeholder="t('Separated by commas', 'Separados por comas')" data-cy="edit-goals" />
      </label>

      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-danger-text">
        {{ t('Red flags', 'Señales rojas') }}
        <textarea v-model="redFlags" rows="2" class="py-2 leading-snug" :class="field" data-cy="edit-red-flags" />
      </label>
      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-warning-text">
        {{ t('Yellow flags', 'Señales amarillas') }}
        <textarea v-model="yellowFlags" rows="2" class="py-2 leading-snug" :class="field" data-cy="edit-yellow-flags" />
      </label>
      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('Sticky note', 'Nota fija') }}
        <textarea v-model="stickyNote" rows="2" class="py-2 leading-snug" :class="field" :placeholder="t('Shown on the record and the visit', 'Se ve en la ficha y en la cita')" data-cy="edit-sticky-note" />
      </label>

      <p v-if="error" role="alert" class="text-[13px] text-danger-text" data-cy="edit-patient-error">{{ error }}</p>
      <AppButton variant="primary" type="submit" :disabled="saving || loading || !stored" data-cy="edit-patient-save">
        {{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}
      </AppButton>
      <AppButton variant="quiet" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</AppButton>
    </form>
  </div>
</template>
