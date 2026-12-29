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

const { showToast } = useToast()

const counting = ref(true)
// The counts could not be read. Not the same as "nothing here": a zero that
// is really a failed read would offer to delete a record that holds facturas,
// and one addressed to them as a tutor is not something the database refuses.
const countFailed = ref(false)
const deleting = ref(false)
const error = ref('')
const typed = ref('')
const counts = ref({ appointments: 0, invoices: 0, files: 0, facturas: 0, thirdPartyCharges: 0 })

const blockedByFacturas = computed(() => counts.value.facturas > 0 || counts.value.thirdPartyCharges > 0)
const canDelete = computed(
  () => !counting.value && !countFailed.value && !blockedByFacturas.value && typed.value.trim().toLowerCase() === props.patientName.trim().toLowerCase(),
)

// Bonos of theirs that relatives also use: deleted with the record, so the
// relatives lose the sessions still on them.
const sharedBonos = ref<{ id: string; name: string; left: number; people: string }[]>([])

async function count() {
  counting.value = true
  countFailed.value = false
  const head = { count: 'exact' as const, head: true }
  // No note count: visit_notes is keyed by appointment, not by patient, so
  // there is no single head-count for it. The copy covers them instead --
  // they go when their appointment does.
  const [appointments, invoices, files, facturas, thirdPartyCharges, shares] = await Promise.all([
    supabase.from('appointments').select('id', head).eq('patient_id', props.patientId),
    supabase.from('invoices').select('id', head).eq('patient_id', props.patientId),
    supabase.from('patient_files').select('id', head).eq('patient_id', props.patientId),
    // Their own, and any addressed to them as a minor's tutor
    // (recipient_patient_id, which is not a foreign key and so would not stop
    // the delete itself).
    supabase.from('facturas').select('id', head).or(`patient_id.eq.${props.patientId},recipient_patient_id.eq.${props.patientId}`),
    supabase.from('third_party_charges').select('id', head).eq('patient_id', props.patientId),
    supabase.from('package_purchases').select('id, package_name, sessions_total, sessions_used, package_purchase_shares!inner(patients(first_name, last_name))').eq('patient_id', props.patientId).eq('is_closed', false),
  ])
  countFailed.value = [appointments, invoices, files, facturas, thirdPartyCharges, shares].some((r) => r.error)
  sharedBonos.value = (shares.data ?? [])
    .map((b) => ({
      id: b.id,
      name: b.package_name,
      left: b.sessions_total - b.sessions_used,
      people: b.package_purchase_shares.flatMap((s) => (s.patients ? [fullNameOf(s.patients)] : [])).join(', '),
    }))
    .filter((b) => b.left > 0)
  counts.value = {
    appointments: appointments.count ?? 0,
    invoices: invoices.count ?? 0,
    files: files.count ?? 0,
    facturas: facturas.count ?? 0,
    thirdPartyCharges: thirdPartyCharges.count ?? 0,
  }
  counting.value = false
}
onMounted(count)

const title = computed(() => {
  if (counting.value || countFailed.value) return t('Delete patient', 'Eliminar paciente')
  if (blockedByFacturas.value) return t('This record cannot be deleted', 'Esta ficha no se puede eliminar')
  return t(`Delete ${props.patientName}?`, `¿Eliminar a ${props.patientName}?`)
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
    // patients_held_are_not_deleted: an owner is keeping this record on purpose.
    const held = /being kept until (\d{4}-\d{2}-\d{2})/.exec(e?.data?.statusMessage ?? '')?.[1]
    if (held) {
      const until = new Date(`${held}T12:00:00`).toLocaleDateString(t('en-GB', 'es-ES'))
      error.value = t(`This record is being kept until ${until}, so it cannot be deleted before then.`, `Esta ficha se conserva hasta el ${until}, así que no se puede eliminar antes.`)
      return
    }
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
  <UiModal :title="title" :busy="deleting" cy="delete-patient" @close="emit('close')">
    <div v-if="counting" class="flex flex-col gap-2.5">
      <UiSkeleton class="h-3.5 w-full rounded" />
      <UiSkeleton class="h-3.5 w-2/3 rounded" />
    </div>

    <p v-else-if="countFailed" role="alert" class="text-[13.5px] leading-[1.6] text-danger-text">
      {{ t('Could not check what this record holds, so it cannot be deleted yet.', 'No se ha podido comprobar qué contiene esta ficha, así que todavía no se puede eliminar.') }}
    </p>

    <!-- The refusal. Not a disabled button: an explanation. -->
    <template v-else-if="blockedByFacturas">
      <p v-if="counts.facturas === 0" class="text-[13.5px] leading-[1.6] text-ink-700">
        {{
          t(
            `${patientName} has visits charged to an insurer or company. What a third party owes the clinic stays on record, so the patient it was for cannot be deleted.`,
            `${patientName} tiene visitas facturadas a una aseguradora o empresa. Lo que debe un tercero a la clínica se conserva, así que no se puede eliminar al paciente.`,
          )
        }}
      </p>
      <p v-else class="text-[13.5px] leading-[1.6] text-ink-700">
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
    </template>

    <template v-else>
      <p class="text-[13.5px] leading-[1.6] text-ink-700">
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

      <p v-for="b in sharedBonos" :key="b.id" class="mt-2.5 text-[13px] leading-[1.55] text-danger-text" data-cy="delete-shared-bono">
        {{
          t(
            `${b.name} is shared with ${b.people}, who will lose it too. Sessions left: ${b.left}.`,
            `${b.name} está compartido con ${b.people}, y también se perderá para ellos. Sesiones que quedan: ${b.left}.`,
          )
        }}
      </p>

      <UiField :label="t(`Type ${patientName} to confirm`, `Escribe ${patientName} para confirmar`)" class="mt-4">
        <UiInput v-model="typed" type="text" autocomplete="off" data-cy="delete-patient-name" />
      </UiField>
      <p v-if="error" role="alert" class="mt-2.5 text-[12.5px] text-danger-text">{{ error }}</p>
    </template>

    <template #footer>
      <template v-if="countFailed && !counting">
        <UiBtn @click="emit('close')">{{ t('Close', 'Cerrar') }}</UiBtn>
        <UiBtn variant="primary" @click="count">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </template>
      <template v-else-if="blockedByFacturas">
        <UiBtn @click="emit('close')">{{ t('Close', 'Cerrar') }}</UiBtn>
        <UiBtn v-if="!archived" variant="primary" @click="emit('archive')">{{ t('Mark as inactive instead', 'Marcar como inactivo') }}</UiBtn>
      </template>
      <template v-else>
        <UiBtn :disabled="deleting" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn v-if="!counting" variant="danger" :disabled="!canDelete" :loading="deleting" @click="remove">
          {{ deleting ? t('Deleting…', 'Eliminando…') : t('Delete permanently', 'Eliminar permanentemente') }}
        </UiBtn>
      </template>
    </template>
  </UiModal>
</template>
