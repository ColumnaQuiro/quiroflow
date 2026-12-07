<script setup lang="ts">
// "Ficha" from the open visit (Mi día redesign, canvas A3): who the patient
// is, as the web's Mi día shows it beside the note -- the web's own column
// (PractitionerPatientRail), so the two cannot disagree: avatar, the red flag
// (never folded), the yellow one, why they come, the appointment's note and
// the patient's own (each folds, remembered), their type with "Cambiar", where
// they are in the plan and what of it is booked, and their tags. "Ver ficha"
// opens the whole record.
defineProps<{ patientId: string; appointmentId: string; startsAt: string; status: string; visitMeta: string; appointmentNote: string | null }>()
const emit = defineEmits<{ close: [] }>()
const t = useT()
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="visit-patient-sheet" v-backdrop-close="() => emit('close')">
    <div
      v-sheet-drag="() => emit('close')"
      class="flex max-h-[calc(100%-24px)] w-full flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-popover md:max-h-[88%] md:max-w-[480px] md:rounded-[18px]"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Patient', 'Ficha')"
    >
      <div class="mx-auto mt-2 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <div class="min-h-0 flex-1 overflow-y-auto" style="padding-bottom: max(env(safe-area-inset-bottom), 1rem)">
        <PractitionerPatientRail :patient-id="patientId" :appointment-id="appointmentId" :starts-at="startsAt" :status="status" :visit-meta="visitMeta" :appointment-note="appointmentNote" class="[&>div]:!px-5 [&>div]:!pt-4">
          <template #actions>
            <NuxtLink :to="`/patients/${patientId}`" class="-my-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle" :title="t('View record', 'Ver ficha')" :aria-label="t('View record', 'Ver ficha')" data-cy="visit-patient-record">
              <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="5.5" r="2.75" /><path d="M2.75 13.5c.7-2.6 2.8-4 5.25-4s4.55 1.4 5.25 4" /></svg>
            </NuxtLink>
            <button type="button" class="-my-1 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle" :title="t('Close', 'Cerrar')" :aria-label="t('Close', 'Cerrar')" data-cy="visit-patient-close" @click="emit('close')">
              <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg>
            </button>
          </template>
        </PractitionerPatientRail>
      </div>
    </div>
  </div>
</template>
