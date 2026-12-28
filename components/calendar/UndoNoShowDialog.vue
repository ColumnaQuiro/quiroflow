<script setup lang="ts">
// «No vino» marked by mistake: the question before the visit is open again.
// Money already raised for missing it is the desk's to take back, so it says so.
defineProps<{ busy: boolean }>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()
const t = useT()
</script>

<template>
  <UiConfirmDialog
    :title="t('Undo the no-show?', '¿Deshacer «No vino»?')"
    :confirm-label="t('Undo no-show', 'Deshacer «No vino»')"
    :cancel-label="t('Keep it', 'Mantenerla')"
    :busy="busy"
    @confirm="emit('confirm')"
    @cancel="emit('cancel')"
  >
    <p class="text-[14px] leading-relaxed text-ink-500">{{ t('The visit goes back to booked. A missed-appointment fee already added stays on their balance.', 'La cita vuelve a quedar reservada. Si ya se añadió un cargo por no presentarse, sigue en su saldo.') }}</p>
  </UiConfirmDialog>
</template>
