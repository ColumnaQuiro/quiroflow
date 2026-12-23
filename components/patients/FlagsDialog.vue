<script setup lang="ts">
// The patient's flags, goals and tags in a dialog, straight into the form:
// the button that opens this says "Edit". Opened from the record's left
// column and from the Clinical tab.
//
// Each field saves as it is left, and whoever opened this reads the patient
// again on `close`. So closing leaves the field being typed in and waits for
// its save: otherwise Escape would bring back the text from before the change.
// Not for ever, though: a connection that hangs must not hold the dialog open.
const SAVE_WAIT_MS = 3000
const props = defineProps<{ patientId: string; title: string }>()
const emit = defineEmits<{ close: [] }>()

const panel = ref<{ settle: () => Promise<void> } | null>(null)
const closing = ref(false)
async function close() {
  if (closing.value) return
  closing.value = true
  await Promise.race([panel.value?.settle(), new Promise((resolve) => setTimeout(resolve, SAVE_WAIT_MS))])
  emit('close')
}
</script>

<template>
  <UiModal :title="props.title" :busy="closing" cy="flags-dialog" @close="close">
    <PatientsFlagsPanel ref="panel" :patient-id="props.patientId" start-editing @done="emit('close')" />
  </UiModal>
</template>
