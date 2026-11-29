<script setup lang="ts">
import { FIELD, HINT, LABEL } from '~/utils/automationUi'
import { serverMessage } from '~/utils/serverMessage'
import type { MergePreviewPatient } from '~/composables/useMergeSamples'

// "Ver como": the email's previews filled with one real patient instead of
// the example one. The patients offered are the automation's own audience
// (the first 50 its group matches; for an event trigger, the clinic's
// patients), and choosing one asks the server to resolve every merge field
// for them exactly as a send would (/api/automations/merge-preview). Every
// preview reads the choice through useMergeSamples, so the drawer and the
// full-screen editor agree.

const b = useBuilder()
const t = useT()
const viewAs = useMergePreviewPatient()
const logAccess = useAccessLog()

const patients = ref<{ id: string; name: string }[]>([])
const loading = ref(false)
const error = ref('')

async function loadPatients() {
  const rule = b.draft.value.rule
  const segment = rule.trigger?.subject === 'group' ? (rule.segment ?? null) : null
  try {
    const res = await useStaffFetch<{ sample: { id: string; name: string }[] }>('/api/automations/segment-preview', {
      method: 'POST',
      body: {
        filters: segment?.filters ?? {},
        audience: segment?.audience ?? null,
        exclude: segment?.exclude ?? [],
        patientIds: segment?.patient_ids ?? [],
        isMarketing: !!rule.is_marketing,
      },
    })
    patients.value = res.sample ?? []
  } catch {
    patients.value = []
  }
}
onMounted(() => {
  if (!b.isLead.value) loadPatients()
})

async function choose(id: string) {
  error.value = ''
  if (!id) {
    viewAs.value = null
    return
  }
  const name = patients.value.find((p) => p.id === id)?.name ?? ''
  loading.value = true
  try {
    const res = await useStaffFetch<Omit<MergePreviewPatient, 'id' | 'name'>>('/api/automations/merge-preview', { method: 'POST', body: { patientId: id } })
    viewAs.value = { id, name, ...res }
    // Their record's data, on screen: an owner can see who looked.
    logAccess('record_opened', id, { via: 'automation_email_preview' })
  } catch (e) {
    error.value = serverMessage(e) ?? t('Could not load that patient.', 'No se ha podido cargar ese paciente.')
  } finally {
    loading.value = false
  }
}
// One chosen from a list that no longer has them (the audience changed) stays shown.
const options = computed(() => (viewAs.value && !patients.value.some((p) => p.id === viewAs.value!.id) ? [{ id: viewAs.value.id, name: viewAs.value.name }, ...patients.value] : patients.value))
</script>

<template>
  <div v-if="!b.isLead.value" class="flex flex-col gap-1" data-test="email-view-as">
    <label :class="LABEL">
      {{ t('View as', 'Ver como') }}
      <select :class="FIELD" :value="viewAs?.id ?? ''" :disabled="loading" data-test="email-view-as-select" @change="choose(($event.target as HTMLSelectElement).value)">
        <option value="">{{ t('An example patient', 'Un paciente de ejemplo') }}</option>
        <option v-for="p in options" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
    </label>
    <p v-if="error" class="text-[12px] text-danger-text" role="alert">{{ error }}</p>
    <p v-else-if="viewAs" :class="HINT" data-test="email-view-as-hint">
      {{ viewAs.viaTutor ? t('With their real details. They are a minor, so it goes to their tutor. A field they have nothing for shows the example.', 'Con sus datos de verdad. Es menor, así que le llega a su tutor. Un dato que no tenga muestra el ejemplo.') : t('With their real details. A field they have nothing for shows the example.', 'Con sus datos de verdad. Un dato que no tenga muestra el ejemplo.') }}
    </p>
    <p v-else :class="HINT">{{ patients.length ? t('Or a patient from this list, with their real details.', 'O un paciente de esta lista, con sus datos de verdad.') : t('No patients to preview with yet.', 'Aún no hay pacientes con los que verlo.') }}</p>
  </div>
</template>
