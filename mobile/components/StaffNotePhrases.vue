<script setup lang="ts">
// The clinic's quick text over a note written in the app (note_phrases): the
// web's own buttons and its "/" list (components/appointments/
// NotePhrases.vue), over whichever part of the screen carries
// `data-note-root`. Phrases are written and edited on the web, under
// Settings › Quick text.
defineProps<{ accountId: string; appointmentTypeId?: string | null; editable: boolean }>()
const { keyboardHeight } = useKeyboardInset()
const mark = ref<HTMLElement | null>(null)
const root = ref<HTMLElement | null>(null)
onMounted(() => (root.value = mark.value?.closest<HTMLElement>('[data-note-root]') ?? null))
</script>

<template>
  <div ref="mark" class="empty:hidden [&>[data-cy=note-phrases]]:border-b [&>[data-cy=note-phrases]]:border-line [&>[data-cy=note-phrases]]:py-2.5">
    <AppointmentsNotePhrases :root="root" :account-id="accountId" :appointment-type-id="appointmentTypeId" :editable="editable" :keyboard-inset="keyboardHeight" />
  </div>
</template>
