<script setup lang="ts">
import { formatPatientAttributeValue, type PatientAttributeSection } from '~/utils/patientAttributes'

// The clinic's own fields on the patient's record (Settings > Custom fields),
// one card per section: the clinical ones on Clinical, the admin ones in
// Datos del paciente. Edited here and saved at once, as the phone numbers
// and the family are, rather than through the record's main form.
//
// A clinical field is read like a visit note. Without visit_notes_access the
// database returns none of their values, and this card does not show at all
// rather than show the fields as blank.
const props = defineProps<{ patientId: string; section: PatientAttributeSection }>()

const t = useT()
const { can } = usePermission()
const { allowed, attributes, values, loading, load, editing, draft, saving, startEditing, save } = usePatientCustomFields(() => props.patientId, () => props.section)
onMounted(load)
watch(() => props.patientId, load)

const title = computed(() => (props.section === 'clinical' ? t('Clinic fields', 'Campos de la clínica') : t('More details', 'Más datos')))
</script>

<template>
  <section
    v-if="allowed && (loading || attributes.length > 0)"
    :aria-labelledby="`custom-fields-${section}-h`"
    class="rounded-card border border-line bg-surface p-4 shadow-card"
    :data-cy="`custom-fields-${section}`"
    :data-ready="loading ? undefined : 'true'"
  >
    <div class="flex items-center justify-between gap-2">
      <h2 :id="`custom-fields-${section}-h`" class="text-[13.5px] font-semibold text-ink-700">{{ title }}</h2>
      <UiIconBtn v-if="!loading && !editing && can('patients_edit')" icon="pencil" :label="t('Edit', 'Editar')" data-cy="custom-fields-edit" @click="startEditing" />
    </div>

    <UiSkeleton v-if="loading" class="mt-3 h-4 w-48 rounded-ctlSm" />

    <dl v-else-if="!editing" class="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
      <div v-for="a in attributes" :key="a.id" data-cy="custom-field" :data-key="a.key">
        <dt class="text-[11.5px] text-ink-muted2">{{ a.label }}</dt>
        <dd class="mt-0.5 whitespace-pre-wrap text-[13.5px]" :class="values[a.id] ? 'text-ink-700' : 'text-ink-faint'" data-cy="custom-field-value">
          {{ formatPatientAttributeValue(a.kind, values[a.id], t) || t('Not recorded', 'Sin registrar') }}
        </dd>
      </div>
    </dl>

    <form v-else class="mt-3 space-y-3" data-cy="custom-fields-form" @submit.prevent="save">
      <div class="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <div v-for="a in attributes" :key="a.id" :class="a.kind === 'long_text' ? 'sm:col-span-2' : ''">
          <label :for="`cf-${a.id}`" class="block text-[12px] font-normal text-ink-muted">{{ a.label }}</label>
          <PatientsAttributeInput v-model="draft[a.id]" :attribute="a" :input-id="`cf-${a.id}`" />
        </div>
      </div>
      <div class="flex justify-end gap-2">
        <UiBtn variant="secondary" size="sm" @click="editing = false">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn type="submit" variant="primary" size="sm" :disabled="saving" data-cy="custom-fields-save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
      </div>
    </form>
  </section>
</template>
