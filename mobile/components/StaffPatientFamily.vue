<script setup lang="ts">
// "Familia" on the app's patient record: who in their family is a patient
// too, each a way to their own record, and under each who manages whose app.
// The web's FamilyCard on the same reads and writes (usePatientFamily), so a
// child linked here gives the parent guardian access as it does there.
import { relationLabel } from '../../utils/familyRelations'
import type { FamilyLink, RelatedPatient } from '../../composables/usePatientFamily'

const props = defineProps<{
  patient: RelatedPatient & { account_id: string; tutor_patient_id?: string | null }
}>()

const t = useT()
const { can } = usePermission()
const { showToast } = useToast()
const { links, managerLinks, loading, failed, load, link, unlink } = usePatientFamily(() => props.patient)
onMounted(load)

const nameOf = (p: RelatedPatient | null) => fullNameOf(p) || t('Patient', 'Paciente') // local-formatter-ok: fullNameOf, plus a word for a relative this role cannot read
const linkedIds = computed(() => [props.patient.id, ...links.value.map((l) => l.related_patient_id)])
const tutorMissing = computed(() => !loading.value && !failed.value && !!props.patient.tutor_patient_id && !linkedIds.value.includes(props.patient.tutor_patient_id))

/** Who manages whom between the two, in one grey line. */
function accessLine(l: FamilyLink): string {
  if (!l.related) return ''
  const between = managerLinks.value.filter((m) => m.manager_patient_id === l.related_patient_id || m.patient_id === l.related_patient_id)
  return between
    .map((m) => {
      const [manager, managed] = m.manager_patient_id === props.patient.id ? [props.patient, l.related!] : [l.related!, props.patient]
      return t(`${manager.first_name} manages ${managed.first_name}'s app`, `${manager.first_name} gestiona la app de ${managed.first_name}`)
    })
    .join(' · ')
}

const adding = ref(false)
const openId = ref<string | null>(null)
const opened = computed(() => links.value.find((l) => l.id === openId.value) ?? null)

async function add(otherId: string, relation: FamilyLink['relation'], done: (saved: boolean) => void) {
  const saved = await link(otherId, relation)
  done(saved)
  if (!saved) {
    showToast(t('The family link could not be saved.', 'No se ha podido guardar el familiar.'), 'error')
    return
  }
  adding.value = false
  await load()
}
async function remove(l: FamilyLink) {
  const removed = await unlink(l)
  // Read again: a row the database would not let go of comes back.
  await load()
  if (!removed || links.value.some((x) => x.id === l.id)) {
    showToast(t('The family link could not be removed.', 'No se ha podido quitar el familiar.'), 'error')
    return
  }
  openId.value = null
}
</script>

<template>
  <RecordSection :title="t('Family', 'Familia')" :action="can('patients_edit') ? t('Add', 'Añadir') : undefined" action-cy="family-add" data-cy="patient-family" @action="adding = true">
    <UiSkeleton v-if="loading" class="mt-2 h-4 w-44 rounded-ctlSm" />
    <p v-else-if="failed" class="mt-1.5 text-[13px] text-danger-text">
      {{ t('Could not load the family.', 'No se ha podido cargar la familia.') }}
      <button type="button" class="min-h-11 underline underline-offset-[3px]" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <ul v-else-if="links.length" class="mt-1">
      <li v-for="l in links" :key="l.id" class="flex items-center border-t border-line-divider first:border-t-0" data-cy="family-link">
        <NuxtLink :to="`/patients/${l.related_patient_id}`" class="flex min-h-[52px] min-w-0 flex-1 flex-col justify-center py-1.5 active:opacity-60">
          <span class="truncate text-[15px] text-ink-900 pii">{{ nameOf(l.related) }}</span>
          <span class="truncate text-[13px] text-ink-muted">
            {{ relationLabel(l.relation, l.related?.gender, t) }}<template v-if="patientAge(l.related?.date_of_birth) !== null"> · {{ t(`${patientAge(l.related?.date_of_birth)} years`, `${patientAge(l.related?.date_of_birth)} años`) }}</template>
          </span>
          <span v-if="accessLine(l)" class="text-[13px] text-ink-muted" data-cy="family-app-access-line">{{ accessLine(l) }}</span>
        </NuxtLink>
        <button v-if="can('patients_edit') && l.related" type="button" class="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl text-ink-muted active:bg-surface-subtle" :aria-label="t(`More for ${nameOf(l.related)}`, `Más de ${nameOf(l.related)}`)" data-cy="family-more" @click="openId = l.id">
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
        </button>
      </li>
    </ul>
    <p v-else class="mt-1.5 text-[13px] text-ink-faint">{{ t('No family members linked.', 'Ningún familiar vinculado.') }}</p>
    <p v-if="tutorMissing" class="mt-1.5 text-[13px] leading-snug text-ink-muted" data-cy="family-tutor-hint">
      {{ t('Their tutor is not in the family yet: add them to give them access from their own app.', 'Su tutor/a aún no está en Familia: añádelo para darle acceso desde su propia app.') }}
    </p>

    <StaffFamilyAddSheet v-if="adding" :patient="patient" :exclude="linkedIds" @save="add" @close="adding = false" />
    <StaffFamilyLinkSheet v-if="opened?.related" :account-id="patient.account_id" :self="patient" :related="opened.related" :relation="opened.relation" :links="managerLinks" @changed="load" @remove="remove(opened)" @close="openId = null" />
  </RecordSection>
</template>
