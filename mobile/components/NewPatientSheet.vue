<script setup lang="ts">
// A new patient from the app: Patients' "+ Nuevo", and "Paciente nuevo" in
// the agenda's patient search. The web's Add Patient (AddPatientModal) cut
// to what the desk asks someone standing in front of it -- name, phone,
// email, date of birth -- with the same insert:
//
// - a client-made id, never .insert().select(): someone who sees only their
//   own patients cannot read back, in the inserting statement, a patient who
//   only becomes theirs with that insert;
// - the default practitioner is the visit's practitioner when booking, and
//   the signed-in one when their patients scope is 'own' (else the record
//   they have just created is one they cannot open);
// - the number in patient_contact_numbers, a typed "+44…" winning over the
//   country, and checked before anything is written.
const props = defineProps<{
  /** What was typed into the search: a phone number goes to the phone,
   *  anything else is split into first name and surname. */
  initialName?: string
  /** Becomes their default practitioner (the visit's, when booking). */
  practitionerId?: string | null
}>()
const emit = defineEmits<{ created: [{ id: string; firstName: string; lastName: string | null }]; close: [] }>()

const supabase = useSupabaseClient()
const createPatient = useCreatePatient()
const { mayCreate } = usePatientDuplicates()
const t = useT()
const { phoneProblem } = usePhoneValidation()
const { context } = usePractitionerContext()

const typed = (props.initialName ?? '').trim()
const typedPhone = /^[+\d][\d\s().-]{5,}$/.test(typed) ? typed : ''
const words = (typedPhone ? '' : typed).split(/\s+/).filter(Boolean)
const capital = (w: string) => (w ? w[0].toUpperCase() + w.slice(1) : '')
const firstName = ref(capital(words[0] ?? ''))
const lastName = ref(words.slice(1).map(capital).join(' '))
const phone = ref(typedPhone)
const email = ref('')
const dateOfBirth = ref('')
const birthDateCheck = computed(() => birthDateToCheck(dateOfBirth.value))
const phoneCountry = ref('ES')
const error = ref('')
const saving = ref(false)
const ownOf = ref<string | null>(null)
const { set: setOwn } = useOwnPatient()
const { showToast } = useToast()

interface FieldConfig { visible: boolean; required: boolean }
const fieldConfig = ref<Record<string, FieldConfig>>({})
const visible = (key: string) => fieldConfig.value[key]?.visible ?? true
const required = (key: string) => fieldConfig.value[key]?.required ?? false

async function loadConfig() {
  if (!context.value) return
  const { data } = await supabase.from('accounts').select('new_patient_field_config, default_phone_country').eq('id', context.value.accountId).maybeSingle()
  const row = data as { new_patient_field_config: Record<string, FieldConfig> | null; default_phone_country: string | null } | null
  fieldConfig.value = row?.new_patient_field_config ?? {}
  phoneCountry.value = row?.default_phone_country || 'ES'
}
const stopLoad = watch(() => context.value?.accountId, (id) => {
  if (!id) return
  loadConfig()
  nextTick(() => stopLoad())
}, { immediate: true })

async function save() {
  if (!context.value || saving.value) return
  error.value = ''
  if (!firstName.value.trim()) {
    error.value = t('The first name is needed.', 'Falta el nombre.')
    return
  }
  const phoneError = phoneProblem(phone.value, phoneCountry.value)
  if (phoneError) {
    error.value = phoneError
    return
  }
  if (emailLooksWrong(email.value)) {
    error.value = t('That email does not look right.', 'Ese correo no parece correcto.')
    return
  }
  if (birthDateCheck.value === 'future') {
    error.value = t('The date of birth is after today. Check the year.', 'La fecha de nacimiento es posterior a hoy. Revisa el año.')
    return
  }
  saving.value = true
  if (!(await mayCreate({ firstName: firstName.value, lastName: lastName.value, email: email.value, phone: phone.value }))) {
    saving.value = false
    return
  }
  const own = !context.value.isOwner && context.value.permissions.patients_scope === 'own'
  const first = firstName.value.trim()
  const last = lastName.value.trim() || null
  // The patient and their number in one transaction: a refused number saves
  // neither, so the sheet stays open and Create can simply be pressed again.
  const { id, error: insertError } = await createPatient(
    {
      account_id: context.value.accountId,
      clinic_id: context.value.clinicId,
      first_name: first,
      last_name: last,
      email: email.value.trim() || null,
      date_of_birth: dateOfBirth.value || null,
      // Someone who sees only their own patients must be this one's
      // practitioner, whichever column the slot was held in: made a colleague's,
      // the new patient was invisible to its creator ("Patient not found").
      default_practitioner_id: own ? context.value.teamMemberId : props.practitionerId || null,
    },
    { phone: phone.value.trim() ? splitDialPrefix(phone.value, phoneCountry.value) : null },
  )
  if (insertError) {
    saving.value = false
    error.value = insertError.message
    return
  }
  if (ownOf.value && (await setOwn(id, ownOf.value))) {
    showToast(t('The patient was created, but not marked as own. Mark it on their record.', 'El paciente se ha creado, pero no como propio. Márcalo en su ficha.'), 'error')
  }
  saving.value = false
  emit('created', { id, firstName: first, lastName: last })
}
</script>

<template>
  <AppSheet :label="t('New patient', 'Paciente nuevo')" :width="460" as="form" cy="new-patient-sheet" @submit.prevent="save" @close="emit('close')">
    <p class="text-[17px] font-semibold text-ink-900">{{ t('New patient', 'Paciente nuevo') }}</p>

    <div class="grid grid-cols-2 gap-2">
      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('First name', 'Nombre') }}
        <input v-model="firstName" required autocomplete="off" autocapitalize="words" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none" data-cy="new-patient-first" />
      </label>
      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('Last name', 'Apellidos') }}
        <input v-model="lastName" autocomplete="off" autocapitalize="words" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none" data-cy="new-patient-last" />
      </label>
    </div>
    <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
      {{ t('Phone', 'Teléfono') }}
      <input v-model="phone" type="tel" inputmode="tel" autocomplete="off" :placeholder="phoneCountry === 'ES' ? '612 345 678' : ''" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none" data-cy="new-patient-phone" />
    </label>
    <label v-if="visible('email')" class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
      {{ t('Email', 'Correo electrónico') }}
      <input v-model="email" type="email" inputmode="email" autocomplete="off" autocapitalize="off" :required="required('email')" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none" />
    </label>
    <label v-if="visible('date_of_birth')" class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
      {{ t('Date of birth', 'Fecha de nacimiento') }}
      <input v-model="dateOfBirth" type="date" :required="required('date_of_birth')" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none" />
      <span v-if="birthDateCheck" class="text-[12px] text-warning-text" data-cy="new-patient-birth-date-check">{{ birthDateCheck === 'future' ? t('This date is after today. Is the year right?', 'Esta fecha es posterior a hoy. ¿Es correcto el año?') : t('Less than a year old. Is the year right?', 'Tiene menos de un año. ¿Es correcto el año?') }}</span>
    </label>
    <PatientsOwnPatientField v-model="ownOf" :default-practitioner-id="practitionerId" />
    <p class="text-[12px] leading-snug text-ink-faint">{{ t('The rest of the record can be filled in later.', 'El resto de la ficha se puede completar después.') }}</p>

    <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>

    <AppButton variant="primary" type="submit" :disabled="saving" data-cy="new-patient-save">
      {{ saving ? t('Saving…', 'Guardando…') : t('Create patient', 'Crear paciente') }}
    </AppButton>
    <AppButton variant="quiet" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</AppButton>
  </AppSheet>
</template>
