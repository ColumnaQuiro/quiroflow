<script setup lang="ts">
import { serverMessage } from '~/utils/serverMessage'

// Deleting an automation, saying first how many people are inside -- they
// leave now and receive nothing more. No name to type (canvas «Automatizaciones
// · propuesta», row 5, 20 Dec 2026): the red button and the count are the
// warning, and «Pausar en su lugar» is offered beside them, because pausing is
// what most people who reach for Delete actually want.

const props = defineProps<{ ruleId: string; name: string; inside: number; enabled?: boolean }>()
const emit = defineEmits<{ deleted: []; cancel: []; pause: [] }>()
const t = useT()
const busy = ref(false)
const error = ref('')

async function remove() {
  busy.value = true
  error.value = ''
  try {
    await useStaffFetch(`/api/automations/${props.ruleId}`, { method: 'DELETE', query: { expectedInside: props.inside } })
    emit('deleted')
  } catch (e) {
    error.value = serverMessage(e) ?? t('Could not delete it.', 'No se ha podido eliminar.')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiConfirmDialog
    tone="danger"
    :title="t(`Delete “${name}”?`, `¿Eliminar «${name}»?`)"
    :confirm-label="t('Delete', 'Eliminar')"
    :cancel-label="t('Cancel', 'Cancelar')"
    :busy="busy"
    @confirm="remove"
    @cancel="emit('cancel')"
  >
    <p class="text-[14px] leading-relaxed text-ink-600" data-test="delete-inside">
      <template v-if="inside > 0">
        {{ inside === 1 ? t('There is 1 person inside:', 'Hay 1 persona dentro:') : t(`There are ${inside} people inside:`, `Hay ${inside} personas dentro:`) }}
        {{ t('they leave now and receive nothing more.', 'salen ahora y no reciben nada más.') }}
      </template>
      {{ t('What was already sent stays on their record and in the Inbox. It cannot be undone.', 'Lo ya enviado se queda en su ficha y en la Bandeja. No se puede deshacer.') }}
    </p>
    <p v-if="error" class="text-[13px] text-danger-text">{{ error }}</p>
    <template v-if="enabled" #aside>
      <button type="button" class="rounded-ctlSm text-[14px] text-ink-900 underline decoration-line-control underline-offset-[3px] outline-none focus-visible:shadow-focus" data-test="delete-pause-instead" @click="emit('pause')">
        {{ t('Pause it instead', 'Pausar en su lugar') }}
      </button>
    </template>
  </UiConfirmDialog>
</template>
