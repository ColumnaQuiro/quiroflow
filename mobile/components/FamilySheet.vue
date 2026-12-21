<script setup lang="ts">
// Family accounts: whose app this is right now. Opened from the avatar on the
// home screen; the list is shared with the web portal
// (components/patient/FamilyList.vue).
const emit = defineEmits<{ close: [] }>()
const t = useT()
const { switchTo } = useFamily()

function choose(patientId: string) {
  switchTo(patientId)
  emit('close')
}
</script>

<template>
  <AppSheet :label="t('Whose account', 'Ver la cuenta de')" cy="family-sheet" @close="emit('close')">
    <div>
      <p class="text-[17px] font-semibold text-ink-900">{{ t('Whose account', 'Ver la cuenta de') }}</p>
      <p class="mt-1 text-[13px] text-ink-muted">{{ t('Book, pay and check in for the people the clinic has linked to you.', 'Reserva, paga y avisa de tu llegada por las personas que la clínica ha vinculado contigo.') }}</p>
    </div>
    <PatientFamilyList @select="choose" />
  </AppSheet>
</template>
