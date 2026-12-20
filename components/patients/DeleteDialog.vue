<script setup lang="ts">
// Deleting a patient record.
//
// Two things make this more than a confirm(). First, it is a cascade: every
// appointment, note, file and ledger row goes with the patient, and the old
// browser confirm() named only two of those counts.
//
// Second, and the reason this dialog refuses as often as it asks: a patient
// with an issued factura CANNOT be deleted. facturas.patient_id cascades,
// but factura_records.factura_id is RESTRICT, so Postgres rejects the whole
// delete with a foreign-key violation -- which the old flow surfaced as the
// raw message "violates foreign key constraint factura_records_factura_id_fkey".
// That restriction is correct: a factura is a VeriFactu chain-signed fiscal
// record, and removing a link would break the chain for every record after
// it. So the dialog checks first and offers Mark as inactive instead, rather than
// letting a clinic press a button that cannot work.
//
// Visits charged to an insurer or company (third_party_charges, 20261023093754)
// refuse the same way: their patient_id is RESTRICT, because what a third party
// owes the clinic must not go quietly with the record.
//
// The delete itself runs on the server, which also removes the patient's
// stored files, avatar and cached PDFs: rows cascade, Storage objects do not.
const props = defineProps<{ patientId: string; patientName: string; archived: boolean }>()
const emit = defineEmits<{ close: []; deleted: []; archive: [] }>()

const supabase = useSupabaseClient()
const t = useT()

// A modal dialog: focus stays inside it, Escape closes it, and focus goes
// back to whatever opened it (useFocusTrap).
const dialogPanel = ref<HTMLElement | null>(null)
useFocusTrap(dialogPanel, () => emit('close'))
const { showToast } = useToast()

const counting = ref(true)
const deleting = ref(false)
const error = ref('')
const typed = ref('')
const counts = ref({ appointments: 0, invoices: 0, files: 0, facturas: 0, thirdPartyCharges: 0 })

const blockedByFacturas = computed(() => counts.value.facturas > 0 || counts.value.thirdPartyCharges > 0)
const canDelete = computed(
  () => !blockedByFacturas.value && typed.value.trim().toLowerCase() === props.patientName.trim().toLowerCase(),
)

onMounted(async () => {
  const head = { count: 'exact' as const, head: true }
  // No note count: visit_notes is keyed by appointment, not by patient, so
  // there is no single head-count for it. The copy covers them instead --
  // they go when their appointment does.
  const [appointments, invoices, files, facturas, thirdPartyCharges] = await Promise.all([
    supabase.from('appointments').select('id', head).eq('patient_id', props.patientId),
    supabase.from('invoices').select('id', head).eq('patient_id', props.patientId),
    supabase.from('patient_files').select('id', head).eq('patient_id', props.patientId),
    // Their own, and any addressed to them as a minor's tutor
    // (recipient_patient_id, which is not a foreign key and so would not stop
    // the delete itself).
    supabase.from('facturas').select('id', head).or(`patient_id.eq.${props.patientId},recipient_patient_id.eq.${props.patientId}`),
    supabase.from('third_party_charges').select('id', head).eq('patient_id', props.patientId),
  ])
  counts.value = {
    appointments: appointments.count ?? 0,
    invoices: invoices.count ?? 0,
    files: files.count ?? 0,
    facturas: facturas.count ?? 0,
    thirdPartyCharges: thirdPartyCharges.count ?? 0,
  }
  counting.value = false
})

async function remove() {
  if (!canDelete.value || deleting.value) return
  deleting.value = true
  error.value = ''
  // Through the server, not a delete from here: the rows cascade but their
  // files in Storage do not, and only the server can read the paths before
  // the delete and remove the objects after it (/api/patients/[id] DELETE).
  // The database still decides whether the record may go.
  try {
    await useStaffFetch(`/api/patients/${props.patientId}`, { method: 'DELETE' })
  } catch (e: any) {
    deleting.value = false
    error.value = `${t('The patient was not deleted. Nothing was removed.', 'No se ha eliminado el paciente. No se ha borrado nada.')} (${e?.data?.statusMessage ?? e?.message ?? ''})`
    return
  }
  deleting.value = false
  showToast(t('Patient deleted', 'Paciente eliminado'))
  emit('deleted')
}

const lines = computed(() =>
  [
    { key: 'appointments', n: counts.value.appointments, label: t('appointment', 'cita'), plural: t('appointments', 'citas') },
    { key: 'invoices', n: counts.value.invoices, label: t('receipt', 'recibo'), plural: t('receipts', 'recibos') },
    { key: 'files', n: counts.value.files, label: t('file', 'archivo'), plural: t('files', 'archivos') },
  ].filter((l) => l.n > 0),
)
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-scrim/30 p-0 lg:items-center lg:p-6" v-backdrop-close="() => emit('close')">
    <div
      ref="dialogPanel" role="dialog"
      aria-modal="true"
      :aria-label="t('Delete patient', 'Eliminar paciente')"
      class="max-h-[92vh] w-full overflow-y-auto rounded-t-card border border-line bg-surface p-5 shadow-popover lg:max-w-[520px] lg:rounded-card"
      style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)"
    >
      <div v-if="counting" class="flex flex-col gap-2.5">
        <UiSkeleton class="h-5 w-48 rounded" />
        <UiSkeleton class="h-3.5 w-full rounded" />
        <UiSkeleton class="h-3.5 w-2/3 rounded" />
      </div>

      <!-- The refusal. Not a disabled button: an explanation. -->
      <template v-else-if="blockedByFacturas">
        <h2 class="text-[17px] font-semibold tracking-tightTitle text-ink-900">
          {{ t('This record cannot be deleted', 'Esta ficha no se puede eliminar') }}
        </h2>
        <p v-if="counts.facturas === 0" class="mt-2.5 text-[13.5px] leading-[1.6] text-ink-700">
          {{
            t(
              `${patientName} has visits charged to an insurer or company. What a third party owes the clinic stays on record, so the patient it was for cannot be deleted.`,
              `${patientName} tiene visitas facturadas a una aseguradora o empresa. Lo que debe un tercero a la clínica se conserva, así que no se puede eliminar al paciente.`,
            )
          }}
        </p>
        <p v-else class="mt-2.5 text-[13.5px] leading-[1.6] text-ink-700">
          {{
            t(
              `${patientName} has ${counts.facturas} issued factura${counts.facturas === 1 ? '' : 's'}. Facturas are fiscal records, chain-signed under VeriFactu: removing one would break the chain for every record issued after it, so they cannot be deleted, and neither can the patient they belong to.`,
              `${patientName} tiene ${counts.facturas} factura${counts.facturas === 1 ? '' : 's'} emitida${counts.facturas === 1 ? '' : 's'}. Las facturas son registros fiscales firmados en cadena conforme a VeriFactu: eliminar una rompería la cadena de todas las posteriores, así que no se pueden borrar, ni tampoco el paciente al que pertenecen.`,
            )
          }}
        </p>
        <p class="mt-2.5 text-[13px] leading-[1.6] text-ink-muted">
          {{
            t(
              'Marking them inactive takes them off the active patient list and out of recalls and campaigns, and keeps the whole record. Visits already booked keep their reminders.',
              'Marcarlo como inactivo lo quita de la lista de pacientes activos, de las recuperaciones y de las campañas, y conserva toda la ficha. Las citas ya reservadas mantienen sus recordatorios.',
            )
          }}
        </p>
        <div class="mt-4 flex flex-col gap-2 lg:flex-row lg:justify-end">
          <button
            type="button"
            class="flex h-9 touch:h-11 items-center justify-center rounded-ctl border border-line-control px-3.5 text-[13.5px] font-normal text-ink-700 outline-none hover:border-line-controlHover focus-visible:shadow-focus lg:h-[34px]"
            @click="emit('close')"
          >
            {{ t('Close', 'Cerrar') }}
          </button>
          <button
            v-if="!archived"
            type="button"
            class="flex h-9 touch:h-11 items-center justify-center rounded-ctl bg-brand px-3.5 text-[13.5px] font-normal text-brand-on outline-none hover:bg-brand-hover focus-visible:shadow-focus lg:h-[34px]"
            @click="emit('archive')"
          >
            {{ t('Mark as inactive instead', 'Marcar como inactivo') }}
          </button>
        </div>
      </template>

      <template v-else>
        <h2 class="text-[17px] font-semibold tracking-tightTitle text-ink-900">
          {{ t(`Delete ${patientName}?`, `¿Eliminar a ${patientName}?`) }}
        </h2>
        <p class="mt-2.5 text-[13.5px] leading-[1.6] text-ink-700">
          {{ t('This is permanent and cannot be undone. It also deletes:', 'Es permanente y no se puede deshacer. También elimina:') }}
        </p>
        <ul v-if="lines.length" class="mt-2.5 flex flex-col gap-1.5">
          <li v-for="line in lines" :key="line.key" class="flex items-center gap-2 text-[13px] text-ink-700">
            <span class="h-1 w-1 shrink-0 rounded-full bg-ink-faint" />
            <span><span class="tabular-nums font-normal">{{ line.n }}</span> {{ line.n === 1 ? line.label : line.plural }}</span>
          </li>
        </ul>
        <p v-else class="mt-2.5 text-[13px] text-ink-muted">
          {{ t('Nothing else is attached to this record yet.', 'No hay nada más asociado a esta ficha todavía.') }}
        </p>
        <p v-if="lines.length" class="mt-2 text-[12.5px] leading-[1.55] text-ink-muted">
          {{
            t(
              'Visit notes go with their appointments, and payments, bonos, care plans, posture assessments, forms and letters go too. WhatsApp and email messages are kept, no longer linked to anyone.',
              'Las notas de visita se eliminan con sus citas, y también los pagos, bonos, planes de cuidados, análisis posturales, formularios y cartas. Los mensajes de WhatsApp y correo se conservan, sin vincular a nadie.',
            )
          }}
        </p>

        <label class="mt-4 block">
          <span class="block text-[13px] font-normal text-ink-700">
            {{ t(`Type ${patientName} to confirm`, `Escribe ${patientName} para confirmar`) }}
          </span>
          <input
            v-model="typed"
            type="text"
            autocomplete="off"
            class="mt-1.5 h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 outline-none focus:border-brand focus:shadow-focus lg:h-[38px] lg:text-[14px]"
          />
        </label>

        <p v-if="error" role="alert" class="mt-2.5 text-[12.5px] text-danger-text">{{ error }}</p>

        <div class="mt-4 flex flex-col gap-2 lg:flex-row lg:justify-end">
          <button
            type="button"
            class="flex h-9 touch:h-11 items-center justify-center rounded-ctl border border-line-control px-3.5 text-[13.5px] font-normal text-ink-700 outline-none hover:border-line-controlHover focus-visible:shadow-focus lg:h-[34px]"
            @click="emit('close')"
          >
            {{ t('Cancel', 'Cancelar') }}
          </button>
          <button
            type="button"
            :disabled="!canDelete || deleting"
            class="flex h-9 touch:h-11 items-center justify-center rounded-ctl bg-danger-text px-3.5 text-[13.5px] font-normal text-danger-on outline-none focus-visible:shadow-focusDanger disabled:cursor-not-allowed disabled:opacity-50 lg:h-[34px]"
            @click="remove"
          >
            {{ deleting ? t('Deleting…', 'Eliminando…') : t('Delete permanently', 'Eliminar permanentemente') }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
