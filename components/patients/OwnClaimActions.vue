<script setup lang="ts">
// The owner's two answers to «Paciente propio de Nora», in the bell (web and
// app; `plain`, as the leave requests beside them) and on the page that lists
// them all.
const props = defineProps<{ patientId: string; size?: 'sm' | 'md'; plain?: boolean }>()
const emit = defineEmits<{ decided: [approved: boolean] }>()
const t = useT()
const { showToast } = useToast()
const { decide } = useOwnPatient()
const busy = ref(false)
async function answer(approve: boolean) {
  if (busy.value) return
  busy.value = true
  const error = await decide(props.patientId, approve)
  busy.value = false
  if (error) showToast(t('Could not save. Try again.', 'No se ha podido guardar. Inténtalo de nuevo.'), 'error')
  else emit('decided', approve)
}
</script>

<template>
  <span class="inline-flex flex-wrap items-center gap-2">
    <UiBtn :size="size ?? 'sm'" :variant="plain ? undefined : 'primary'" :disabled="busy" data-cy="own-approve" @click="answer(true)">{{ t('Approve', 'Aprobar') }}</UiBtn>
    <UiBtn :size="size ?? 'sm'" :disabled="busy" data-cy="own-reject" @click="answer(false)">{{ t('They are the clinic’s', 'Es del centro') }}</UiBtn>
  </span>
</template>
