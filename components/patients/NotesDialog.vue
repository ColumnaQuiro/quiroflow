<script setup lang="ts">
// The visit-note dialog the patient record opens, from Clinical and from
// Appointments alike. It was two copies of the same markup until it gained
// "History": the patient's completed forms in a column beside the note, so
// an assessment can be written while reading what the patient filled in.
// Practitioners used to open that form in a second browser tab for exactly
// this, and the dialog covered the whole record, forms included.
const props = defineProps<{ appointmentId: string; patientId: string }>()
const emit = defineEmits<{ close: [] }>()

const t = useT()

// Remembered per browser: whoever opens it once for an assessment wants it
// there the next time, and whoever does not never sees it. A blocked
// storage only means it starts closed.
const HISTORY_KEY = 'notes-dialog-history-open'
function readHistoryOpen() {
  try {
    return localStorage.getItem(HISTORY_KEY) === '1'
  } catch {
    return false
  }
}
const historyOpen = ref(readHistoryOpen())
function toggleHistory() {
  historyOpen.value = !historyOpen.value
  try {
    localStorage.setItem(HISTORY_KEY, historyOpen.value ? '1' : '0')
  } catch {
    // Not remembered; it still toggles.
  }
}
</script>

<template>
  <UiModal :title="t('Visit notes', 'Notas de la visita')" :size="historyOpen ? 'xl' : 'md'" cy="notes-dialog" @close="emit('close')">
    <template #header-actions>
      <UiBtn size="sm" :variant="historyOpen ? 'primary' : 'secondary'" :aria-pressed="historyOpen" data-cy="notes-dialog-history" @click="toggleHistory">
        {{ t('History', 'Historial') }}
      </UiBtn>
    </template>
    <!-- Each column scrolls on its own, so reading down a long form does
         not scroll the note being written out of view. Stacked on a phone,
         where there is no room beside it. -->
    <div :class="historyOpen ? 'md:grid md:grid-cols-2 md:gap-6' : ''">
      <section v-if="historyOpen" class="mb-6 border-b border-line-divider pb-6 md:mb-0 md:max-h-[calc(100dvh-10rem)] md:overflow-y-auto md:border-b-0 md:border-r md:pb-0 md:pr-6" :aria-label="t('Completed forms', 'Formularios completados')">
        <PatientsDocHistory :patient-id="props.patientId" />
      </section>
      <div :class="historyOpen ? 'md:max-h-[calc(100dvh-10rem)] md:overflow-y-auto' : ''">
        <AppointmentsNotesPanel :appointment-id="props.appointmentId" />
      </div>
    </div>
  </UiModal>
</template>
