<script setup lang="ts">
import { addDaysToDate, addMonthsToDate } from '~/utils/clinicClock'
import { isIcd10Code, parseDiagnosisCodes } from '~/utils/superbill'

// A patient's superbill (US) for a period: what it will say, then download it
// or email it. The document is server/utils/superbillData.ts; this asks it for
// a preview (?preview=1) as the period or the codes change, so what is shown
// here is what will print.
const props = defineProps<{ patientId: string }>()
const emit = defineEmits<{ close: [] }>()
const t = useT()
const supabase = useSupabaseClient()
const today = useClinicToday()

interface Preview {
  from: string
  to: string
  lines: number
  totals: { chargeCents: number; discountCents: number; paidCents: number; balanceCents: number }
  planNames: string[]
  withoutCode: number
  withoutCharge: number
  diagnoses: { code: string; description: string | null }[]
  providers: { name: string; credentials: string | null; npi: string | null }[]
  hasEmail: boolean
  canContact: boolean
}

const monthStart = (d: string) => `${d.slice(0, 7)}-01`
const from = ref(monthStart(today.value))
const to = ref(today.value)
const presets = computed(() => {
  const thisMonth = monthStart(today.value)
  const lastMonth = addMonthsToDate(thisMonth, -1)
  return [
    { key: 'this', label: t('This month', 'Este mes'), from: thisMonth, to: today.value },
    { key: 'last', label: t('Last month', 'Mes pasado'), from: lastMonth, to: addDaysToDate(thisMonth, -1) },
    { key: 'year', label: t('This year', 'Este año'), from: `${today.value.slice(0, 4)}-01-01`, to: today.value },
  ]
})
function usePreset(p: { from: string; to: string }) {
  from.value = p.from
  to.value = p.to
}

const codesText = ref('')
const codesTouched = ref(false)
const saveForPatient = ref(false)
const codes = computed(() => parseDiagnosisCodes(codesText.value))
const badCodes = computed(() => codes.value.filter((c) => !isIcd10Code(c)))

const preview = ref<Preview | null>(null)
const error = ref('')
const periodValid = computed(() => /^\d{4}-\d{2}-\d{2}$/.test(from.value) && /^\d{4}-\d{2}-\d{2}$/.test(to.value) && from.value <= to.value)

function query(extra: Record<string, string> = {}) {
  const q = new URLSearchParams({ from: from.value, to: to.value, ...extra })
  if (codesTouched.value && codes.value.length && !badCodes.value.length) q.set('codes', codes.value.join(','))
  return q.toString()
}

let seq = 0
async function load() {
  if (!periodValid.value) return
  const mine = ++seq
  error.value = ''
  try {
    const data = await useStaffFetch<Preview>(`/api/patients/${props.patientId}/superbill?${query({ preview: '1' })}`)
    if (mine !== seq) return
    preview.value = data
    // The codes it starts from (the patient's, or the clinic's defaults), until
    // somebody types their own.
    if (!codesTouched.value) codesText.value = data.diagnoses.map((d) => d.code).join(', ')
  } catch (e: any) {
    if (mine === seq) error.value = e?.data?.statusMessage ?? t('The superbill could not be prepared.', 'No se ha podido preparar el superbill.')
  }
}
watch([from, to], load, { immediate: true })
function onCodesChange() {
  codesTouched.value = true
  if (!badCodes.value.length) {
    codesText.value = codes.value.join(', ')
    load()
  }
}

const busy = ref(false)
const message = ref('')
async function rememberCodes() {
  if (!saveForPatient.value || !codesTouched.value || badCodes.value.length) return
  await supabase.from('patients').update({ diagnosis_codes: codes.value }).eq('id', props.patientId)
}
async function download() {
  busy.value = true
  message.value = ''
  try {
    await rememberCodes()
    const blob = await useStaffFetch<Blob>(`/api/patients/${props.patientId}/superbill?${query()}`, { responseType: 'blob' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `superbill-${from.value}-${to.value}.pdf`
    a.click()
    URL.revokeObjectURL(url)
  } catch (e: any) {
    message.value = e?.data?.statusMessage ?? t('The superbill could not be downloaded.', 'No se ha podido descargar el superbill.')
  }
  busy.value = false
}
async function send() {
  busy.value = true
  message.value = ''
  try {
    await rememberCodes()
    await useStaffFetch(`/api/patients/${props.patientId}/superbill/send`, {
      method: 'POST',
      body: { from: from.value, to: to.value, codes: codesTouched.value ? codes.value.join(',') : undefined },
    })
    message.value = t('Superbill emailed.', 'Superbill enviado por correo.')
  } catch (e: any) {
    message.value = e?.data?.statusMessage ?? t('The superbill could not be sent.', 'No se ha podido enviar el superbill.')
  }
  busy.value = false
}

const missingNpi = computed(() => (preview.value?.providers ?? []).some((p) => !p.npi))
const inputClass = UI_CONTROL_CLASS
</script>

<template>
  <UiModal :title="t('Superbill', 'Superbill')" size="md" :busy="busy" cy="superbill-dialog" @close="emit('close')">
    <div class="flex flex-col gap-5 py-1">
      <!-- Period -->
      <div class="flex flex-col gap-2">
        <span class="text-[13px] text-ink-500">{{ t('Period', 'Periodo') }}</span>
        <div class="flex flex-wrap items-center gap-2">
          <input v-model="from" type="date" :max="to" :class="[inputClass, 'w-[150px]']" :aria-label="t('From', 'Desde')" data-cy="superbill-from" />
          <span class="text-ink-500">–</span>
          <input v-model="to" type="date" :min="from" :class="[inputClass, 'w-[150px]']" :aria-label="t('To', 'Hasta')" data-cy="superbill-to" />
        </div>
        <div class="flex flex-wrap gap-3">
          <button v-for="p in presets" :key="p.key" type="button" class="text-[13px] text-ink-500 underline-offset-[3px] hover:text-ink-900 hover:underline" @click="usePreset(p)">{{ p.label }}</button>
        </div>
      </div>

      <!-- What it will say -->
      <div class="flex flex-col gap-1 border-y border-line-row py-3 text-[14px] text-ink-900" data-cy="superbill-summary">
        <template v-if="preview && !error">
          <p v-if="preview.lines === 0" class="text-ink-500">{{ t('No visits with a CPT code and a charge in this period.', 'No hay visitas con código CPT y cobro en este periodo.') }}</p>
          <p v-else class="tabular-nums">
            {{ preview.lines === 1 ? t('1 visit', '1 visita') : t(`${preview.lines} visits`, `${preview.lines} visitas`) }}
            · {{ formatMoney(preview.totals.chargeCents) }} {{ t('charged', 'cobrado') }}
            <template v-if="preview.totals.discountCents > 0">· {{ formatMoney(preview.totals.discountCents) }} {{ t('discount', 'descuento') }}</template>
            · {{ formatMoney(preview.totals.paidCents) }} {{ t('paid', 'pagado') }}
            · {{ t('balance', 'saldo') }} {{ formatMoney(preview.totals.balanceCents) }}
          </p>
          <p v-if="preview.withoutCode > 0" class="text-[13px] text-ink-500">
            {{ t(`Visits left off, their appointment type has no CPT code: ${preview.withoutCode}`, `Visitas fuera, su tipo de cita no tiene código CPT: ${preview.withoutCode}`) }}
          </p>
          <p v-if="preview.withoutCharge > 0" class="text-[13px] text-ink-500">
            {{ t(`Visits left off, nothing was charged for them in QuiroFlow: ${preview.withoutCharge}`, `Visitas fuera, no se cobraron en QuiroFlow: ${preview.withoutCharge}`) }}
          </p>
          <p v-for="p in preview.providers" :key="p.name" class="text-[13px] text-ink-500">
            {{ [p.name, p.credentials].filter(Boolean).join(', ') }} · {{ p.npi ? `NPI ${p.npi}` : t('no NPI yet', 'sin NPI') }}
          </p>
          <p v-if="missingNpi" class="text-[13px] text-warning-text">{{ t('Add the NPI in Settings › Superbills before sending it to an insurer.', 'Añade el NPI en Ajustes › Superbills antes de enviarlo a un seguro.') }}</p>
        </template>
        <p v-else-if="error" class="text-[13px] text-danger-text">{{ error }}</p>
        <UiSkeleton v-else class="h-5 w-3/4" />
      </div>

      <!-- Diagnosis codes -->
      <label class="flex flex-col gap-1.5 text-[13px] text-ink-500">
        {{ t('Diagnosis codes (ICD-10)', 'Códigos de diagnóstico (ICD-10)') }}
        <input v-model="codesText" type="text" placeholder="M99.01, M99.02, M99.04" :class="[inputClass, 'w-full font-mono', badCodes.length ? 'border-danger-text' : '']" data-cy="superbill-codes" @change="onCodesChange" />
        <span v-if="badCodes.length" class="text-danger-text">{{ t(`Not an ICD-10 code: ${badCodes.join(', ')}`, `No es un código ICD-10: ${badCodes.join(', ')}`) }}</span>
        <span v-else-if="preview" class="leading-snug">{{ preview.diagnoses.map((d) => (d.description ? `${d.code} ${d.description}` : d.code)).join(' · ') }}</span>
      </label>
      <label v-if="codesTouched" class="flex items-center gap-2 text-[13.5px] text-ink-900">
        <input v-model="saveForPatient" type="checkbox" class="h-4 w-4 accent-ink-900" data-cy="superbill-save-codes" />
        {{ t('Use these codes for this patient from now on', 'Usar estos códigos para este paciente a partir de ahora') }}
      </label>

      <p v-if="message" class="text-[13px] text-ink-500" data-cy="superbill-message">{{ message }}</p>
    </div>

    <template #footer>
      <UiBtn
        variant="secondary"
        size="sm"
        :disabled="busy || !preview || !preview.hasEmail || !preview.canContact || preview.lines === 0 || badCodes.length > 0"
        :title="preview && !preview.hasEmail ? t('The patient has no email address', 'El paciente no tiene correo') : preview && !preview.canContact ? t('Not sent to a patient who is under age or marked do not contact', 'No se envía a un paciente menor de edad o marcado como no contactar') : undefined"
        data-cy="superbill-send"
        @click="send"
      >
        {{ t('Email to patient', 'Enviar al paciente') }}
      </UiBtn>
      <UiBtn variant="primary" size="sm" :disabled="busy || !periodValid || badCodes.length > 0" data-cy="superbill-download" @click="download">{{ t('Download PDF', 'Descargar PDF') }}</UiBtn>
    </template>
  </UiModal>
</template>
