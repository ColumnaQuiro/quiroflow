<script setup lang="ts">
// Documents the clinic shared with this patient.
definePageMeta({ layout: 'portal' })

const t = useT()
const { patient } = usePortalPatient()
const patientId = computed(() => patient.value?.id ?? '')
const { documents, loading, loadError, reload, busyId, open } = usePatientDocuments(() => patientId.value)
</script>

<template>
  <div>
    <PatientPageHead
      :title="t('Documents', 'Documentos')"
      :lead="t('Reports, consent forms and anything else your clinic has shared with you.', 'Informes, consentimientos y cualquier otro documento que tu clínica haya compartido contigo.')"
    />

    <PatientCard flush>
      <div v-if="loading" class="space-y-3 p-4">
        <UiSkeleton class="h-9 touch:h-11 w-full rounded-ctl" />
        <UiSkeleton class="h-9 touch:h-11 w-full rounded-ctl" />
      </div>
      <ul v-else-if="documents.length > 0" class="divide-y divide-line-divider">
        <li v-for="file in documents" :key="file.id" class="flex items-center gap-3 px-4 py-3.5">
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl bg-surface-subtle text-ink-muted">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M4 2h5l3 3v9H4zM9 2v3.2h3" /></svg>
          </span>
          <div class="min-w-0 flex-1">
            <p class="truncate text-[13.5px] font-normal text-ink-900">{{ file.file_name }}</p>
            <p class="text-[12px] text-ink-faint">
              {{ new Date(file.created_at).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES'))) }}
              <template v-if="fileSizeLabel(file.size_bytes)"> &middot; {{ fileSizeLabel(file.size_bytes) }}</template>
            </p>
            <!-- What the practitioner wrote with it (a Pizarra sent from the visit). -->
            <p v-if="file.patient_note" class="mt-1.5 whitespace-pre-line text-[13px] leading-[1.45] text-ink-700" data-cy="document-note">{{ file.patient_note }}</p>
          </div>
          <button
            type="button"
            class="shrink-0 rounded-ctlSm border border-line-control px-2.5 py-1 text-[12px] font-normal text-ink-600 hover:border-line-controlHover hover:text-ink-900 disabled:opacity-50"
            :disabled="busyId === file.id"
            @click="open(file)"
          >
            {{ busyId === file.id ? t('Opening…', 'Abriendo…') : t('Open', 'Abrir') }}
          </button>
        </li>
      </ul>
      <PatientLoadError v-else-if="loadError" @retry="reload" />
      <PatientEmpty v-else :text="t('Your clinic has not shared any documents with you yet.', 'Tu clínica todavía no ha compartido ningún documento contigo.')" />
    </PatientCard>
  </div>
</template>
