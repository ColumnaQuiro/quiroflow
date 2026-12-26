<script setup lang="ts">
// How many of the changes the clinic lets a patient make on their own they
// have used since they last came (Settings > App de pacientes > Visibilidad),
// and «Permitir otro cambio» once there are none left: one more, from the app
// or WhatsApp, without waiting for them to come. Nothing shows for a clinic
// with no limit, nor for a patient who has changed nothing.
const props = defineProps<{ patientId: string; canEdit?: boolean }>()

const supabase = useSupabaseClient()
const t = useT()
const { showToast } = useToast()

const allowance = ref<{ max: number | null; used: number } | null>(null)
const allowing = ref(false)

async function load() {
  allowance.value = null
  const id = props.patientId
  const { data } = await supabase.rpc('get_patient_change_allowance', { p_patient_id: id })
  if (id === props.patientId) allowance.value = (data as { max: number | null; used: number } | null) ?? null
}
onMounted(load)
watch(() => props.patientId, load)

const max = computed(() => allowance.value?.max ?? 0)
const used = computed(() => allowance.value?.used ?? 0)
const none = computed(() => used.value >= max.value)

async function allow() {
  allowing.value = true
  const { data, error } = await supabase.rpc('allow_patient_change', { p_patient_id: props.patientId })
  allowing.value = false
  if (error) {
    showToast(t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return
  }
  allowance.value = data as { max: number | null; used: number }
  showToast(t('They can make one more change.', 'Ya puede hacer un cambio más.'))
}
</script>

<template>
  <div v-if="max > 0 && used > 0" class="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-card border border-line bg-surface px-4 py-3" data-cy="change-allowance">
    <div class="min-w-[200px] flex-1">
      <p class="text-[13.5px] text-ink-900" data-cy="change-allowance-count">{{ t(`${used} of ${max} changes since their last visit`, `${used} de ${max} cambios desde su última visita`) }}</p>
      <p v-if="none" class="mt-0.5 text-[13px] text-ink-500">{{ t('Your team has to make the next one.', 'El siguiente lo tiene que hacer tu equipo.') }}</p>
    </div>
    <UiBtn v-if="none && canEdit" :disabled="allowing" data-cy="change-allowance-allow" @click="allow">{{ t('Allow another change', 'Permitir otro cambio') }}</UiBtn>
  </div>
</template>
