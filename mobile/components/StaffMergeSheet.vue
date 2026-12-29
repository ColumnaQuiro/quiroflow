<script lang="ts">
export interface MergePerson {
  id: string
  first_name: string
  last_name: string | null
  email: string | null
  date_of_birth: string | null
  external_reference: string | null
}
</script>

<script setup lang="ts">
// Merge a duplicate record into this one, or this one into it, as the web's
// MergePatientModal: find the other record, see what each one holds, say
// which one stays, and confirm -- nothing brings the other back. Counting
// both sides and the merge itself are usePatientMerge, shared with the web.
import { formatMoney } from '../../utils/money'
import type { PatientHoldings } from '../../composables/usePatientMerge'

const props = defineProps<{ patient: MergePerson }>()
const emit = defineEmits<{ merged: [survivorId: string]; close: [] }>()
const t = useT()
const { formatShortDateYear } = useDates()
const { showToast } = useToast()
const confirm = useAppConfirm()
const { holdingsFor, merge, appLoginWarning } = usePatientMerge()

const other = ref<MergePerson | null>(null)
const keep = ref<string>('current')
const mine = ref<PatientHoldings | null>(null)
const theirs = ref<PatientHoldings | null>(null)
const holdingsFailed = ref(false)
const merging = ref(false)
const error = ref('')

const survivor = computed(() => (keep.value === 'current' ? props.patient : other.value))
const duplicate = computed(() => (keep.value === 'current' ? other.value : props.patient))
const appWarning = computed(() => appLoginWarning(mine.value, theirs.value))
const kept = computed(() => (keep.value === 'current' ? mine.value : theirs.value))
const moving = computed(() => (keep.value === 'current' ? theirs.value : mine.value))

async function readHoldings() {
  const id = other.value?.id
  if (!id) return
  holdingsFailed.value = false
  const [own, found] = await Promise.all([mine.value ?? holdingsFor(props.patient.id), holdingsFor(id)])
  if (own) mine.value = own
  // Another record was picked meanwhile: these are not its numbers.
  if (other.value?.id !== id) return
  theirs.value = found
  holdingsFailed.value = !own || !found
}
function pick(p: MergePerson | null) {
  other.value = p
  theirs.value = null
  holdingsFailed.value = false
  error.value = ''
  keep.value = 'current'
  void readHoldings()
}

function detail(p: MergePerson) {
  return [p.external_reference || t('no reference', 'sin referencia'), p.email, p.date_of_birth ? formatShortDateYear(p.date_of_birth) : null].filter(Boolean).join(' · ')
}
const sides = computed(() => (other.value ? [{ value: 'current', p: props.patient }, { value: 'other', p: other.value }].map(({ value, p }) => ({ value, label: fullNameOf(p), note: detail(p), cy: `merge-keep-${value}` })) : []))
const rows = computed(() => {
  const line = (label: string, of: (h: PatientHoldings) => string | number) => ({ label, kept: kept.value ? of(kept.value) : '—', moving: moving.value ? of(moving.value) : '—' })
  return [
    line(t('Appointments', 'Citas'), (h) => h.appointments),
    line(t('Receipts', 'Recibos'), (h) => h.invoices),
    line(t('Bonos', 'Bonos'), (h) => h.bonos),
    line(t('Credit', 'Crédito'), (h) => formatMoney(h.creditCents)),
    line(t('Docs and files', 'Documentos y archivos'), (h) => h.docs + h.files),
  ]
})

async function askMerge() {
  const stays = survivor.value
  const goes = duplicate.value
  if (!stays || !goes || !mine.value || !theirs.value || merging.value) return
  const sure = await confirm.ask({
    title: t(`Merge ${fullNameOf(goes)} into ${fullNameOf(stays)}?`, `¿Fusionar ${fullNameOf(goes)} en ${fullNameOf(stays)}?`),
    body: t(
      `Every appointment, receipt, factura, payment, bono and credit entry moves onto ${fullNameOf(stays)}, and the other record is deleted. This can't be undone.`,
      `Todas las citas, recibos, facturas, pagos, bonos y créditos pasarán a ${fullNameOf(stays)}, y el otro registro se eliminará. Esta acción no se puede deshacer.`,
    ),
    confirmLabel: t('Merge', 'Fusionar'),
    cancelLabel: t('Cancel', 'Cancelar'),
    danger: true,
  })
  if (!sure) return
  merging.value = true
  error.value = ''
  try {
    const refused = await merge(stays.id, goes.id)
    if (refused) {
      error.value = refused
      return
    }
    showToast(t('Patients merged', 'Pacientes fusionados'))
    emit('merged', stays.id)
  } finally {
    merging.value = false
  }
}
// Not while it runs: what happened would go unsaid.
function close() {
  if (!merging.value) emit('close')
}
</script>

<template>
  <RecordSheet :title="t('Merge patient', 'Fusionar paciente')" :tall="!other" :width="520" cy="merge-patient" @close="close">
    <template v-if="!other">
      <p class="text-[14px] leading-snug text-ink-muted">{{ t('Find the duplicate record for this person. Everything on it moves across and the record is deleted.', 'Busca el registro duplicado de esta persona. Todo lo suyo se traslada y el registro se elimina.') }}</p>
      <StaffPatientPicker select="id, first_name, last_name, email, date_of_birth, external_reference" :exclude="() => [patient.id]" :label="t('Find the duplicate', 'Buscar el duplicado')" cy="merge" @pick="(p) => pick(p as MergePerson)" />
    </template>
    <template v-else>
      <RecordChoice v-model="keep" :label="t('Which record stays', 'Qué ficha se queda')" :options="sides" />
      <table class="w-full text-[14px] text-ink-900">
        <thead>
          <tr class="text-[13px] text-ink-muted">
            <th class="py-1.5 text-left font-normal">{{ t('On each record', 'En cada ficha') }}</th>
            <th class="py-1.5 pl-2 text-right font-normal">{{ t('Already kept', 'Ya en la que queda') }}</th>
            <th class="py-1.5 pl-2 text-right font-normal">{{ t('Moves across', 'Se traslada') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.label" class="border-t border-line-divider">
            <td class="py-2">{{ r.label }}</td>
            <td class="py-2 pl-2 text-right tabular-nums">{{ r.kept }}</td>
            <td class="py-2 pl-2 text-right tabular-nums">{{ r.moving }}</td>
          </tr>
        </tbody>
      </table>
      <p class="text-[13px] leading-snug text-ink-muted">{{ t('The kept record keeps its own details; only its blank fields are filled in from the other. Tags and contact numbers from both are kept.', 'El registro conservado mantiene sus datos; solo se rellenan sus campos vacíos con los del otro. Se conservan las etiquetas y los teléfonos de ambos.') }}</p>
      <p v-if="appWarning" class="text-[13px] leading-snug text-warning-text" data-cy="merge-app-warning">{{ appWarning }}</p>
      <p v-if="holdingsFailed" role="alert" class="text-[13px] text-danger-text">{{ t('Could not read what each record holds, so they cannot be merged yet.', 'No se ha podido leer lo que tiene cada ficha, así que todavía no se pueden fusionar.') }}</p>
      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    </template>
    <template v-if="other" #footer>
      <div class="grid grid-cols-2 gap-2">
        <AppButton :disabled="merging" @click="pick(null)">{{ t('Pick another', 'Elegir otro') }}</AppButton>
        <AppButton v-if="holdingsFailed" variant="primary" @click="readHoldings">{{ t('Try again', 'Reintentar') }}</AppButton>
        <AppButton v-else variant="primary" :disabled="!mine || !theirs || merging" data-cy="merge-submit" @click="askMerge">{{ merging ? t('Merging…', 'Fusionando…') : t('Merge', 'Fusionar') }}</AppButton>
      </div>
    </template>
  </RecordSheet>
</template>
