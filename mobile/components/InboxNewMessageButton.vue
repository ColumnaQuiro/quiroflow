<script setup lang="ts">
// "Nuevo mensaje" in the app's Inbox: the web's (components/inbox/NewMessage.vue)
// as a button in the header and a sheet to find the patient in.
const emit = defineEmits<{ pick: [patientId: string] }>()
const t = useT()
const open = ref(false)
function pick(patientId: string) {
  open.value = false
  emit('pick', patientId)
}
</script>

<template>
  <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle" :aria-label="t('New message', 'Nuevo mensaje')" data-cy="inbox-new" @click="open = true">
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
  </button>
  <!-- Out of the Inbox's folding head, which cuts what is drawn past it
       (composables/useFoldingHead.ts). -->
  <Teleport v-if="open" to="body"><StaffQuickPatient :title="t('New message', 'Nuevo mensaje')" cy="new-message" @pick="pick" @close="open = false" /></Teleport>
</template>
