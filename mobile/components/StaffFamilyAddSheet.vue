<script setup lang="ts">
// Link a family member: find the person, say what they are to this patient.
// Linking an adult's child under 16 gives the parent guardian access at once
// (the database does it), so that is said before saving.
import { FAMILY_RELATIONS, relationLabel, type FamilyRelation } from '../../utils/familyRelations'
import { automaticGuardian } from '../../utils/familyAppAccess'
import type { RelatedPatient } from '../../composables/usePatientFamily'

const props = defineProps<{ patient: RelatedPatient; exclude: string[] }>()
const emit = defineEmits<{ save: [otherId: string, relation: FamilyRelation, done: (saved: boolean) => void]; close: [] }>()
const t = useT()

const picked = ref<RelatedPatient | null>(null)
const relation = ref<FamilyRelation>('parent')
const saving = ref(false)
const autoGuardian = computed(() => (picked.value ? automaticGuardian(relation.value, props.patient, picked.value) : null))
const options = computed(() => FAMILY_RELATIONS.map((r) => ({ value: r, label: relationLabel(r, picked.value?.gender, t), cy: `family-relation-${r}` })))

function save() {
  if (!picked.value || saving.value) return
  saving.value = true
  emit('save', picked.value.id, relation.value, () => (saving.value = false))
}
</script>

<template>
  <RecordSheet :title="t('Add a family member', 'Añadir un familiar')" :tall="!picked" cy="family-add-sheet" @close="emit('close')">
    <StaffPatientPicker v-if="!picked" select="id, first_name, last_name, gender, date_of_birth, is_minor" :exclude="() => exclude" :label="t('Search patient by name…', 'Buscar paciente por nombre…')" cy="family" @pick="(p) => (picked = p as RelatedPatient)" />
    <template v-else>
      <div class="flex items-center gap-2">
        <p class="min-w-0 flex-1 truncate text-[16px] text-ink-900 pii">{{ fullNameOf(picked) }}</p>
        <button type="button" class="flex h-11 shrink-0 items-center px-1 text-[14px] text-ink-900 underline decoration-line-control underline-offset-4" @click="picked = null">{{ t('Change', 'Cambiar') }}</button>
      </div>
      <RecordChoice v-model="relation" :label="t(`${picked.first_name} is ${patient.first_name}'s…`, `${picked.first_name} es … de ${patient.first_name}`)" :options="options" />
      <p v-if="autoGuardian" class="text-[13px] leading-snug text-ink-muted" data-cy="family-auto-guardian-hint">
        {{ t(
          `${autoGuardian.parent.first_name} will manage ${autoGuardian.child.first_name}'s app as their guardian, with full access. You can remove it once saved.`,
          `${autoGuardian.parent.first_name} gestionará la app de ${autoGuardian.child.first_name} como tutor/a, con acceso completo. Puedes quitarlo después de guardar.`,
        ) }}
      </p>
    </template>
    <template v-if="picked" #footer>
      <AppButton variant="primary" :disabled="saving" data-cy="family-save" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Add', 'Añadir') }}</AppButton>
    </template>
  </RecordSheet>
</template>
