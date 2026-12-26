<script setup lang="ts">
// Said in place of «Cambiar» once the patient has made the changes the clinic
// lets them make on their own (Settings > App de pacientes > Visibilidad):
// how many, and that the next one is arranged by writing. The visit stands
// meanwhile, and cancelling it is still theirs.
const props = defineProps<{
  max: number
  /** The visit's day and time, for the message left ready to send. */
  when: string
  /** Where messages are; without it, the text alone (the clinic turned them off). */
  messagesTo?: string
}>()

const t = useT()
const { draft } = usePatientMessageDraft()

function write() {
  draft.value = t(
    `Hello, could I change my visit on ${props.when} to another time? `,
    `Hola, ¿podría cambiar mi cita del ${props.when} a otro momento? `,
  )
  return navigateTo(props.messagesTo!)
}
</script>

<template>
  <div data-cy="patient-change-limit">
    <p class="text-[13px] leading-snug text-ink-muted">
      {{ max === 1
        ? t('You have already made 1 change. To change it again, write to us.', 'Ya has hecho 1 cambio. Para cambiarla otra vez, escríbenos.')
        : t(`You have already made ${max} changes. To change it again, write to us.`, `Ya has hecho ${max} cambios. Para cambiarla otra vez, escríbenos.`) }}
    </p>
    <button v-if="messagesTo" type="button" class="mt-2.5 h-11 w-full rounded-ctl border border-line-control text-[13.5px] font-normal text-ink-900" data-cy="patient-change-limit-write" @click="write">
      {{ t('Write to the clinic', 'Escribir a la clínica') }}
    </button>
  </div>
</template>
