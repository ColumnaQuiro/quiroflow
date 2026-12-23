<script setup lang="ts">
// The patient's flags, goals and tags in a dialog, straight into the form:
// the button that opens this says "Edit". Opened from the record's left
// column and from the Clinical tab.
//
// Each field saves as it is left, and whoever opened this reads the patient
// again on `close`. So closing leaves the field being typed in and waits for
// its save: otherwise Escape would bring back the text from before the change.
const props = defineProps<{ patientId: string; title: string }>()
const emit = defineEmits<{ close: [] }>()

const panel = ref<{ settle: () => Promise<void> } | null>(null)
const closing = ref(false)
async function close() {
  if (closing.value) return
  closing.value = true
  await panel.value?.settle()
  emit('close')
}
</script>

<template>
  <UiModal :title="props.title" :busy="closing" cy="flags-dialog" @close="close">
    <PatientsFlagsPanel ref="panel" :patient-id="props.patientId" start-editing @done="emit('close')" />
  </UiModal>
</template>
