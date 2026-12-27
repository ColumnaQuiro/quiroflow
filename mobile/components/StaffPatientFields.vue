<script setup lang="ts">
// The clinic's own fields on the record (Settings › Custom fields): the admin
// ones on the summary, the clinical ones on the Clinical tab, for a role that
// reads visit notes. Read here, edited together in a sheet. Nothing at all
// for a clinic with none in that section.
import { formatPatientAttributeValue, type PatientAttributeSection } from '../../utils/patientAttributes'

const props = defineProps<{ patientId: string; section: PatientAttributeSection }>()
const t = useT()
const { can } = usePermission()
const { allowed, attributes, values, loading, load, editing, draft, saving, startEditing, save } = usePatientCustomFields(() => props.patientId, () => props.section)
const failed = ref(false)
async function read() {
  failed.value = false
  try {
    await load()
  } catch {
    failed.value = true
  }
}
onMounted(read)
const title = computed(() => (props.section === 'clinical' ? t('Clinic fields', 'Campos de la clínica') : t('More details', 'Más datos')))
</script>

<template>
  <RecordSection v-if="allowed && (failed || attributes.length)" :title="title" :action="!loading && attributes.length && can('patients_edit') ? t('Edit', 'Editar') : undefined" action-cy="custom-fields-edit" :data-cy="`custom-fields-${section}`" @action="startEditing">
    <p v-if="failed" class="mt-1.5 text-[13px] text-danger-text">
      {{ t('Could not load these details.', 'No se han podido cargar estos datos.') }}
      <button type="button" class="min-h-11 underline underline-offset-[3px]" @click="read">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <dl v-else class="mt-1.5 space-y-2">
      <div v-for="a in attributes" :key="a.id" data-cy="custom-field" :data-key="a.key">
        <dt class="text-[13px] text-ink-muted">{{ a.label }}</dt>
        <dd class="whitespace-pre-wrap break-words text-[14px] leading-snug" :class="values[a.id] ? 'text-ink-900' : 'text-ink-faint'" data-cy="custom-field-value">{{ formatPatientAttributeValue(a.kind, values[a.id], t) || t('Not recorded', 'Sin registrar') }}</dd>
      </div>
    </dl>
    <RecordSheet v-if="editing" as="form" :title="title" cy="custom-fields-form" @submit.prevent="save" @close="editing = false">
      <div v-for="a in attributes" :key="a.id">
        <label :for="`cf-${a.id}`" class="block text-[13px] text-ink-muted">{{ a.label }}</label>
        <PatientsAttributeInput v-model="draft[a.id]" :attribute="a" :input-id="`cf-${a.id}`" />
      </div>
      <template #footer>
        <AppButton type="submit" variant="primary" :disabled="saving" data-cy="custom-fields-save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</AppButton>
      </template>
    </RecordSheet>
  </RecordSection>
</template>
