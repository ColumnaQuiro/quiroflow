<script setup lang="ts">
// The booking screen when there is nothing to choose: the clinic does not
// take this from the app, or the patient has made the changes they can make
// on their own and the next one is arranged by writing.
defineProps<{ rescheduling: boolean; changeLimit: boolean; canWrite: boolean }>()
const t = useT()
</script>

<template>
  <div class="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center text-sm text-ink-muted" :data-cy="changeLimit ? 'book-change-limit' : undefined">
    <template v-if="changeLimit">
      <p>{{ t('You have used the changes you can make on your own. Write to the clinic and they will sort it out with you.', 'Ya has hecho los cambios que puedes hacer por tu cuenta. Escribe a la clínica y lo ven contigo.') }}</p>
      <AppButton v-if="canWrite" to="/messages" variant="primary" data-cy="book-change-limit-write">{{ t('Write to the clinic', 'Escribir a la clínica') }}</AppButton>
    </template>
    <p v-else-if="rescheduling">{{ t("This appointment can't be moved from the app — please contact the clinic.", 'Esta cita no se puede cambiar desde la app: contacta con la clínica.') }}</p>
    <p v-else>{{ t("Online booking isn't available for your clinic right now — please contact them directly.", 'Ahora mismo tu clínica no tiene disponible la reserva online: contacta directamente con ella.') }}</p>
  </div>
</template>
