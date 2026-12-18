<script setup lang="ts">
import type { TablesUpdate } from '~/types/database.types'
import { isCptCode, isIcd10Code, isNpi, parseDiagnosisCodes, ICD10_DESCRIPTIONS } from '~/utils/superbill'
// Settings › Superbills (clinics in the United States): what a superbill says
// about the clinic, its practitioners and each kind of visit. A superbill is
// the itemized statement a patient sends their insurer to be reimbursed
// (server/utils/superbillData.ts); nothing is stored per superbill, so a code
// changed here is on every one printed from now on.
//
// Saved as it is changed, like Settings › Receipts.
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

interface ClinicRow { id: string; name: string; legal_name: string | null; tax_id: string | null; address: string | null }
interface MemberRow { id: string; full_name: string | null; credentials: string | null; npi: string | null }
interface TypeRow { id: string; name: string; cpt_code: string | null; cpt_units: number; default_price_cents: number | null }

const clinics = ref<ClinicRow[]>([])
const members = ref<MemberRow[]>([])
const types = ref<TypeRow[]>([])
const groupNpi = ref('')
const placeOfService = ref('11')
const adultText = ref('')
const childText = ref('')
const emailAfterVisit = ref(true)

async function load() {
  loading.value = true
  const [{ data: account }, { data: c }, { data: m }, { data: ty }] = await Promise.all([
    supabase
      .from('accounts')
      .select('superbill_group_npi, superbill_place_of_service, superbill_diagnoses_adult, superbill_diagnoses_child, superbill_email_after_visit')
      .eq('id', store.accountId!)
      .maybeSingle(),
    supabase.from('clinics').select('id, name, legal_name, tax_id, address').eq('account_id', store.accountId!).is('archived_at', null).order('created_at'),
    supabase.from('team_members').select('id, full_name, credentials, npi').eq('account_id', store.accountId!).eq('is_practitioner', true).is('deleted_at', null).order('full_name'),
    supabase.from('appointment_types').select('id, name, cpt_code, cpt_units, default_price_cents').eq('account_id', store.accountId!).is('archived_at', null).order('sort_order'),
  ])
  if (account) {
    groupNpi.value = account.superbill_group_npi ?? ''
    placeOfService.value = account.superbill_place_of_service
    adultText.value = account.superbill_diagnoses_adult.join(', ')
    childText.value = account.superbill_diagnoses_child.join(', ')
    emailAfterVisit.value = account.superbill_email_after_visit
  }
  clinics.value = (c ?? []) as ClinicRow[]
  members.value = (m ?? []) as MemberRow[]
  types.value = ((ty ?? []) as TypeRow[]).map((x) => ({ ...x, cpt_code: x.cpt_code ?? '' }))
  loading.value = false
}
onMounted(load)

// Read back: an update a policy refuses is not an error, it changes nothing.
async function write<T extends 'accounts' | 'clinics' | 'team_members' | 'appointment_types'>(table: T, id: string, update: TablesUpdate<T>) {
  saveState.value = 'saving'
  // Typed as one of the four: each has an `id`, but supabase-js cannot resolve
  // .eq('id') on a table name that is still a type parameter.
  const { data, error } = await supabase.from(table as 'accounts').update(update as TablesUpdate<'accounts'>).eq('id', id).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return false
  }
  saveState.value = 'saved'
  return true
}

const errors = reactive<Record<string, string>>({})

function saveClinic(c: ClinicRow) {
  write('clinics', c.id, { legal_name: c.legal_name?.trim() || null, tax_id: c.tax_id?.trim() || null })
}

function saveMember(m: MemberRow) {
  const npi = (m.npi ?? '').trim()
  if (npi && !isNpi(npi)) {
    errors[`npi-${m.id}`] = t('An NPI is ten digits.', 'Un NPI tiene diez dígitos.')
    return
  }
  delete errors[`npi-${m.id}`]
  write('team_members', m.id, { npi: npi || null, credentials: m.credentials?.trim() || null })
}

function saveType(ty: TypeRow) {
  const code = (ty.cpt_code ?? '').trim().toUpperCase()
  if (code && !isCptCode(code)) {
    errors[`cpt-${ty.id}`] = t('A CPT code is five characters, like 98941.', 'Un código CPT tiene cinco caracteres, como 98941.')
    return
  }
  delete errors[`cpt-${ty.id}`]
  ty.cpt_code = code
  const units = Math.min(99, Math.max(1, Math.round(Number(ty.cpt_units) || 1)))
  ty.cpt_units = units
  write('appointment_types', ty.id, { cpt_code: code || null, cpt_units: units })
}

function saveGroupNpi() {
  const npi = groupNpi.value.trim()
  if (npi && !isNpi(npi)) {
    errors.group = t('An NPI is ten digits.', 'Un NPI tiene diez dígitos.')
    return
  }
  delete errors.group
  write('accounts', store.accountId!, { superbill_group_npi: npi || null })
}

function savePlaceOfService() {
  write('accounts', store.accountId!, { superbill_place_of_service: placeOfService.value })
}

function saveDiagnoses(which: 'adult' | 'child') {
  const text = which === 'adult' ? adultText : childText
  const codes = parseDiagnosisCodes(text.value)
  const bad = codes.filter((c) => !isIcd10Code(c))
  if (bad.length) {
    errors[which] = t(`Not an ICD-10 code: ${bad.join(', ')}`, `No es un código ICD-10: ${bad.join(', ')}`)
    return
  }
  delete errors[which]
  text.value = codes.join(', ')
  write('accounts', store.accountId!, which === 'adult' ? { superbill_diagnoses_adult: codes } : { superbill_diagnoses_child: codes })
}

async function setEmailAfterVisit(on: boolean) {
  emailAfterVisit.value = on
  if (!(await write('accounts', store.accountId!, { superbill_email_after_visit: on }))) emailAfterVisit.value = !on
}

function describe(text: string) {
  return parseDiagnosisCodes(text)
    .map((c) => (ICD10_DESCRIPTIONS[c] ? `${c} ${ICD10_DESCRIPTIONS[c]}` : c))
    .join(' · ')
}

const placesOfService = computed(() => [
  { value: '11', label: t('11 · Office', '11 · Consulta') },
  { value: '02', label: t('02 · Telehealth', '02 · Teleconsulta') },
  { value: '10', label: t('10 · Telehealth at home', '10 · Teleconsulta en casa') },
  { value: '12', label: t('12 · Home', '12 · Domicilio') },
])

const inputClass = UI_CONTROL_CLASS
const hint = 'text-[13px] leading-snug text-ink-500'
const h2 = 'text-[16px] font-medium text-ink-900'
const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-b border-line-row py-2'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Superbills', 'Superbills')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-10" data-cy="superbill-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-col gap-1.5">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Superbills', 'Superbills') }}</h2>
            <p :class="hint">{{ t('Itemized statements your patients send to their insurance to be reimbursed. Each visit is listed with its CPT code, the diagnosis codes and the practitioner’s NPI.', 'Los extractos detallados que tus pacientes envían a su seguro para que les reembolse. Cada visita sale con su código CPT, los códigos de diagnóstico y el NPI del profesional.') }}</p>
          </header>

          <template v-if="loading">
            <UiSkeleton class="h-24 w-full rounded-ctl" />
            <UiSkeleton class="h-64 w-full rounded-ctl" />
          </template>
          <template v-else>
            <!-- The clinic -->
            <section aria-labelledby="h-sb-clinic" class="flex flex-col">
              <h3 id="h-sb-clinic" :class="[h2, 'pb-3']">{{ t('Clinic', 'Clínica') }}</h3>
              <div v-for="c in clinics" :key="c.id" :class="[row, 'border-t']">
                <span class="flex min-w-[180px] flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ c.name }}</span>
                  <span :class="hint">{{ c.address || t('No address: add it in Settings › Clinics.', 'Sin dirección: añádela en Ajustes › Clínicas.') }}</span>
                </span>
                <label class="flex flex-col gap-1 text-[13px] text-ink-500">
                  {{ t('Name on the statement', 'Nombre en el extracto') }}
                  <input v-model="c.legal_name" type="text" :class="[inputClass, 'w-[200px]']" data-cy="superbill-legal-name" @change="saveClinic(c)" />
                </label>
                <label class="flex flex-col gap-1 text-[13px] text-ink-500">
                  {{ t('Tax ID (EIN)', 'Tax ID (EIN)') }}
                  <input v-model="c.tax_id" type="text" placeholder="12-3456789" :class="[inputClass, 'w-[140px]']" data-cy="superbill-ein" @change="saveClinic(c)" />
                </label>
              </div>
              <label :class="row">
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ t('Group NPI', 'NPI de grupo') }}</span>
                  <span v-if="errors.group" class="text-[13px] text-danger-text">{{ errors.group }}</span>
                  <span v-else :class="hint">{{ t('Optional. Leave it empty if you bill under each practitioner’s own NPI.', 'Opcional. Déjalo vacío si facturas con el NPI de cada profesional.') }}</span>
                </span>
                <input v-model="groupNpi" type="text" inputmode="numeric" maxlength="10" :class="[inputClass, 'w-[140px]']" data-cy="superbill-group-npi" @change="saveGroupNpi" />
              </label>
              <label :class="row">
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ t('Place of service', 'Lugar del servicio') }}</span>
                  <span :class="hint">{{ t('The code insurers use for where visits happen.', 'El código que usan los seguros para dónde se atiende.') }}</span>
                </span>
                <select v-model="placeOfService" :class="[inputClass, 'w-[220px] pr-7']" data-cy="superbill-pos" @change="savePlaceOfService">
                  <option v-for="p in placesOfService" :key="p.value" :value="p.value">{{ p.label }}</option>
                </select>
              </label>
            </section>

            <!-- Practitioners -->
            <section aria-labelledby="h-sb-team" class="flex flex-col">
              <div class="flex flex-col gap-1 pb-3">
                <h3 id="h-sb-team" :class="h2">{{ t('Practitioners', 'Profesionales') }}</h3>
                <p :class="hint">{{ t('A superbill names the practitioner who saw the patient, with their NPI.', 'El superbill indica el profesional que atendió al paciente, con su NPI.') }}</p>
              </div>
              <div v-for="m in members" :key="m.id" :class="[row, 'first:border-t']">
                <span class="min-w-[160px] flex-1 text-[14.5px] text-ink-900">{{ m.full_name }}</span>
                <label class="flex flex-col gap-1 text-[13px] text-ink-500">
                  {{ t('Credentials', 'Títulos') }}
                  <input v-model="m.credentials" type="text" placeholder="DC" :class="[inputClass, 'w-[140px]']" data-cy="superbill-credentials" @change="saveMember(m)" />
                </label>
                <label class="flex flex-col gap-1 text-[13px] text-ink-500">
                  {{ t('NPI (individual)', 'NPI (individual)') }}
                  <input v-model="m.npi" type="text" inputmode="numeric" maxlength="10" :class="[inputClass, 'w-[140px]', errors[`npi-${m.id}`] ? 'border-danger-text' : '']" data-cy="superbill-npi" @change="saveMember(m)" />
                </label>
                <span v-if="errors[`npi-${m.id}`]" class="w-full text-[13px] text-danger-text">{{ errors[`npi-${m.id}`] }}</span>
              </div>
              <p v-if="members.length === 0" :class="hint">{{ t('No practitioners yet: mark someone as a practitioner in Settings › Team.', 'Aún no hay profesionales: marca a alguien como profesional en Ajustes › Equipo.') }}</p>
            </section>

            <!-- Codes by appointment type -->
            <section aria-labelledby="h-sb-codes" class="flex flex-col">
              <div class="flex flex-col gap-1 pb-3">
                <h3 id="h-sb-codes" :class="h2">{{ t('Codes by appointment type', 'Códigos por tipo de cita') }}</h3>
                <p :class="hint">{{ t('Printed on each line of the superbill. Leave the code empty for anything insurance doesn’t reimburse: it is left off.', 'Se imprime en cada línea del superbill. Deja el código vacío en lo que el seguro no reembolsa: no aparece.') }}</p>
              </div>
              <div class="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-4 border-b border-line-row pb-2 text-[13px] text-ink-500">
                <span>{{ t('Appointment type', 'Tipo de cita') }}</span>
                <span class="w-[110px]">{{ t('CPT code', 'Código CPT') }}</span>
                <span class="w-[64px]">{{ t('Units', 'Unidades') }}</span>
                <span class="w-[80px] text-right">{{ t('Price', 'Precio') }}</span>
              </div>
              <div v-for="ty in types" :key="ty.id" class="border-b border-line-row py-2">
                <div class="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-4">
                  <span class="truncate text-[14.5px] text-ink-900">{{ ty.name }}</span>
                  <input v-model="ty.cpt_code" type="text" maxlength="5" placeholder="98941" :aria-label="t(`CPT code for ${ty.name}`, `Código CPT de ${ty.name}`)" :class="[inputClass, 'w-[110px] font-mono uppercase', errors[`cpt-${ty.id}`] ? 'border-danger-text' : '']" data-cy="superbill-cpt" @change="saveType(ty)" />
                  <input v-model.number="ty.cpt_units" type="number" min="1" max="99" :aria-label="t(`Units for ${ty.name}`, `Unidades de ${ty.name}`)" :class="[inputClass, 'w-[64px] text-right']" @change="saveType(ty)" />
                  <span class="w-[80px] text-right text-[14px] tabular-nums text-ink-700">{{ ty.default_price_cents ? formatMoney(ty.default_price_cents) : t('Free', 'Gratis') }}</span>
                </div>
                <p v-if="errors[`cpt-${ty.id}`]" class="pt-1 text-[13px] text-danger-text">{{ errors[`cpt-${ty.id}`] }}</p>
              </div>
            </section>

            <!-- Diagnosis codes -->
            <section aria-labelledby="h-sb-dx" class="flex flex-col">
              <div class="flex flex-col gap-1 pb-3">
                <h3 id="h-sb-dx" :class="h2">{{ t('Diagnosis codes (ICD-10)', 'Códigos de diagnóstico (ICD-10)') }}</h3>
                <p :class="hint">{{ t('What a superbill starts with when the patient has none of their own. They can be changed on each superbill and saved for the patient.', 'Con los que empieza un superbill si el paciente no tiene los suyos. Se cambian en cada superbill y se guardan para el paciente.') }}</p>
              </div>
              <label :class="[row, 'border-t']">
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ t('Adults', 'Adultos') }}</span>
                  <span v-if="errors.adult" class="text-[13px] text-danger-text">{{ errors.adult }}</span>
                  <span v-else :class="hint">{{ describe(adultText) || '—' }}</span>
                </span>
                <input v-model="adultText" type="text" placeholder="M99.01, M99.02, M99.04" :class="[inputClass, 'w-[240px] font-mono']" data-cy="superbill-dx-adult" @change="saveDiagnoses('adult')" />
              </label>
              <label :class="row">
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ t('Children (under 18)', 'Niños (menores de 18)') }}</span>
                  <span v-if="errors.child" class="text-[13px] text-danger-text">{{ errors.child }}</span>
                  <span v-else :class="hint">{{ describe(childText) || '—' }}</span>
                </span>
                <input v-model="childText" type="text" placeholder="M99.01" :class="[inputClass, 'w-[240px] font-mono']" data-cy="superbill-dx-child" @change="saveDiagnoses('child')" />
              </label>
            </section>

            <!-- After each visit -->
            <section aria-labelledby="h-sb-email" class="flex flex-col">
              <h3 id="h-sb-email" :class="[h2, 'pb-1']">{{ t('After each visit', 'Después de cada visita') }}</h3>
              <SettingsSwitchRow
                :model-value="emailAfterVisit"
                tone="ink"
                data-cy="superbill-email-after-visit"
                :title="t('Attach the visit’s superbill to the receipt email', 'Adjuntar el superbill de la visita al correo del recibo')"
                :description="t('Goes out with the receipt when the visit is paid, to patients who get their receipts by email (Settings › Receipts).', 'Sale con el recibo al cobrar la visita, a los pacientes que reciben sus recibos por correo (Ajustes › Recibos).')"
                @update:model-value="setEmailAfterVisit"
              />
            </section>
          </template>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />
  </div>
</template>
