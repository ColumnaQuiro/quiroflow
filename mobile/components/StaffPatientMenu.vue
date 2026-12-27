<script setup lang="ts">
// The record's "···": what is done to a patient once in a while. Marking them
// inactive or active by hand (patients.status, as the web's header does),
// recording a pregnancy, and merging a duplicate.
import type { UiMenuItemDef } from '../../components/ui/Menu.vue'
import type { MergePerson } from './StaffMergeSheet.vue'

const props = defineProps<{
  patient: MergePerson & { status: string; gender: string | null; is_minor: boolean; pregnancy_due_date: string | null; pregnancy_multiples: number | null; pregnancy_notes: string | null }
}>()
const emit = defineEmits<{ changed: []; merged: [survivorId: string] }>()
const supabase = useSupabaseClient()
const t = useT()
const { can } = usePermission()
const { showToast } = useToast()

const merging = ref(false)
const pregnancyOpen = ref(false)
const busy = ref(false)

async function toggleStatus() {
  if (busy.value) return
  busy.value = true
  const next = props.patient.status === 'active' ? 'inactive' : 'active'
  // Selected back: an update RLS refuses matches no rows and answers success.
  const { data, error } = await supabase.from('patients').update({ status: next }).eq('id', props.patient.id).select('id')
  busy.value = false
  if (error || !data?.length) {
    const what = next === 'inactive' ? t("Couldn't mark the patient inactive", 'No se ha podido marcar como inactivo') : t("Couldn't mark the patient active", 'No se ha podido marcar como activo')
    showToast(error ? `${what}. (${error.message})` : `${what}. ${t("You don't have permission to change this record.", 'No tienes permiso para cambiar esta ficha.')}`, 'error')
    return
  }
  showToast(next === 'inactive' ? t('Marked as inactive', 'Marcado como inactivo') : t('Marked as active', 'Marcado como activo'))
  emit('changed')
}

const items = computed<UiMenuItemDef[]>(() => {
  const list: UiMenuItemDef[] = []
  if (can('patients_edit')) {
    if (!props.patient.pregnancy_due_date && !props.patient.is_minor && props.patient.gender !== 'male') list.push({ label: t('Record a pregnancy', 'Registrar embarazo'), action: () => (pregnancyOpen.value = true), cy: 'patient-menu-pregnancy' })
    list.push({ label: props.patient.status === 'active' ? t('Mark as inactive', 'Marcar como inactivo') : t('Mark as active', 'Marcar como activo'), action: toggleStatus, disabled: busy.value, cy: 'patient-menu-status' })
  }
  if (can('patients_delete_merge')) list.push({ label: t('Merge patient', 'Fusionar paciente'), action: () => (merging.value = true), divider: list.length > 0, cy: 'patient-menu-merge' })
  return list
})
function onMerged(survivorId: string) {
  merging.value = false
  emit('merged', survivorId)
}
</script>

<template>
  <div v-if="items.length">
    <UiMenu :name="fullNameOf(patient)" :items="items" cy="patient-menu" />
    <StaffPregnancySheet v-if="pregnancyOpen" :patient="patient" @saved="emit('changed')" @close="pregnancyOpen = false" />
    <StaffMergeSheet v-if="merging" :patient="patient" @merged="onMerged" @close="merging = false" />
  </div>
</template>
