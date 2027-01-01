<script setup lang="ts">
// Which columns the patient list shows (UiColumnsMenu), remembered in this
// browser by the page (utils/patientColumns.ts).
import { DEFAULT_PATIENT_COLUMNS, type PatientColumn } from '~/utils/patientColumns'

const columns = defineModel<PatientColumn[]>({ required: true })
const t = useT()

// In PATIENT_COLUMN_ORDER, which is the table's.
const ALL = computed<{ key: PatientColumn; label: string }[]>(() => [
  { key: 'dob', label: t('Date of birth', 'Fecha de nacimiento') },
  { key: 'contact', label: t('Contact', 'Contacto') },
  { key: 'status', label: t('Status', 'Estado') },
  { key: 'lastVisit', label: t('Last visit', 'Última visita') },
  { key: 'nextVisit', label: t('Next visit', 'Próxima cita') },
  { key: 'carePlan', label: t('Care plan', 'Plan de cuidados') },
  { key: 'tags', label: t('Tags', 'Etiquetas') },
  { key: 'balance', label: t('Balance', 'Saldo') },
])
</script>

<template>
  <UiColumnsMenu :model-value="columns" :fixed="t('Patient', 'Paciente')" :options="ALL" :defaults="DEFAULT_PATIENT_COLUMNS" @update:model-value="columns = $event as PatientColumn[]" />
</template>
