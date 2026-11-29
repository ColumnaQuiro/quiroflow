<script setup lang="ts">
import { audienceConditionsText } from '~/utils/automationDescribe'
import type { PatientFilters } from '~/utils/patientFilters'
import type { PatientSegment } from '~/composables/usePatientSegments'

// "Guardar como segmento": the group's conditions as one of the clinic's
// saved segments (Patients › segments), named and shared in the same dialog
// the Patients page uses. The conditions are saved as they are (`rules`,
// useAudiencePatients' asSegmentFilters); only a send still on an old filter
// with no condition yet is translated, and then opened only when all of it
// converts (AudienceTools says which cannot): a segment missing one would be
// a wider group under the same name.
//
// "Que esta automatización use el segmento", on by default, aims the send at
// the segment itself from then on, so an edit to the segment reaches it;
// unticked, the automation keeps its own copy of the conditions.

const props = defineProps<{ filters: PatientFilters; count?: number | null }>()
const emit = defineEmits<{ saved: [segment: PatientSegment, linked: boolean]; cancel: [] }>()
const t = useT()
const store = useAccountStore()
const { create } = usePatientSegments()
const { showToast } = useToast()

const b = useBuilder()
const link = ref(true)
const busy = ref(false)

const chips = computed(() => {
  const f = props.filters
  const out: string[] = []
  const conditions = audienceConditionsText(t, f.rules, b.lookup.value)
  if (conditions) out.push(conditions)
  if (f.futureAppointment) out.push(f.futureAppointment === 'yes' ? t('Has a future appointment', 'Con próxima cita') : t('No future appointment', 'Sin próxima cita'))
  if (f.balance) out.push(f.balance === 'owing' ? t('Balance: owes money', 'Saldo: debe dinero') : t('Balance: in credit', 'Saldo: a favor'))
  if (f.clinic === 'all' && !f.rules) out.push(t('Every location', 'Todas las sedes'))
  else if (f.clinic) out.push(t(`Location: ${store.clinics.find((c) => c.id === f.clinic)?.name ?? '—'}`, `Sede: ${store.clinics.find((c) => c.id === f.clinic)?.name ?? '—'}`))
  return out
})

async function save(name: string, shared: boolean) {
  busy.value = true
  try {
    const segment = await create(name, shared, props.filters)
    emit('saved', segment, link.value)
  } catch {
    showToast(t('The segment could not be saved.', 'No se ha podido guardar el segmento.'), 'error')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <PatientsSegmentDialog mode="create" kind="segment" :busy="busy" @save="save" @cancel="emit('cancel')">
    <div class="flex flex-col gap-2 rounded-ctl border border-line bg-surface-subtle p-3" data-test="audience-save-conditions">
      <div class="flex items-baseline justify-between gap-2">
        <span class="text-[13px] font-semibold text-ink-900">{{ t('Conditions it saves', 'Condiciones que guarda') }}</span>
        <span v-if="typeof count === 'number'" class="text-[12px] text-ink-muted">{{ t(`${count} patients today`, `hoy ${count} pacientes`) }}</span>
      </div>
      <div class="flex flex-wrap gap-1.5">
        <span v-for="c in chips" :key="c" class="inline-flex min-h-6 items-center rounded-pill border border-brand-tintBorder bg-brand-tint px-2.5 text-[12px] font-medium text-brand-text">{{ c }}</span>
      </div>
      <p class="text-[12px] text-ink-muted">{{ t('Communication preferences are not saved in the segment: each send decides them.', 'Las preferencias de comunicación no se guardan en el segmento: se deciden en cada envío.') }}</p>
    </div>
    <label class="flex items-start gap-2 text-[13px] text-ink-700">
      <input v-model="link" type="checkbox" class="mt-0.5 h-4 w-4 accent-brand" data-test="audience-save-link" />
      <span>
        {{ t('Have this automation use the segment', 'Que esta automatización use el segmento') }}
        <span class="block text-[12px] text-ink-faint">{{ t('If someone changes the segment, the automation uses the new conditions. Untick it to keep this copy.', 'Si alguien cambia el segmento, la automatización usa las condiciones nuevas. Si lo desmarcas, se queda con esta copia.') }}</span>
      </span>
    </label>
  </PatientsSegmentDialog>
</template>
