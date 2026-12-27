<script setup lang="ts">
import { FAMILY_RELATIONS, relationLabel, type FamilyRelation } from '~/utils/familyRelations'
import { automaticGuardian } from '~/utils/familyAppAccess'
import { patientAge } from '~/utils/patientAge'
import type { FamilyLink, FamilyManagerLink, RelatedPatient } from '~/composables/usePatientFamily'

// "Familia" on a patient's record: the people in their family who are
// patients too, each a link to their own record -- the mother who brings the
// two children, the couple who come on the same afternoon. Added and removed
// here, saved at once, both ways (utils/familyRelations.ts). The tutor of a
// minor stays where it was (Datos del paciente): that one decides who hears
// about the visits, this one only says who is who.
//
// Under each link, "Acceso en la app" (FamilyAppAccess.vue): whether one of
// the two manages the other's account from their own login. Separate from the
// link on purpose -- being someone's sibling gives no access to their record.
// The one exception is a child under 16: linking them here as an adult's son
// or daughter gives that parent guardian access at once
// (20261111191740_family_access_minors_automatic.sql), removable below.
// Removing the link removes any access between the two with it, since the
// access is only shown, and only taken away, under the link.

// `preloaded`: on the Overview the links and the app access arrive with the
// tab's one request (patient_overview). null while that request is out, the
// rows once it is in; left out, the card reads its own. Adding and removing
// read again from here either way.
const props = defineProps<{
  patient: { id: string; account_id: string; first_name: string; last_name?: string | null; date_of_birth?: string | null; is_minor?: boolean | null; user_id?: string | null; tutor_patient_id?: string | null }
  preloaded?: { links: unknown[]; managers: unknown[] } | null
}>()

const t = useT()
const { can } = usePermission()
const { showToast } = useToast()

const { links, managerLinks, loading, load, link, unlink } = usePatientFamily(() => props.patient)
const self = computed<RelatedPatient>(() => ({
  id: props.patient.id,
  first_name: props.patient.first_name,
  last_name: props.patient.last_name ?? null,
  gender: null,
  date_of_birth: props.patient.date_of_birth ?? null,
  is_minor: props.patient.is_minor ?? null,
  user_id: props.patient.user_id ?? null,
}))
watch(
  () => props.preloaded,
  (given, was) => {
    if (given) {
      links.value = given.links as FamilyLink[]
      managerLinks.value = given.managers as FamilyManagerLink[]
      loading.value = false
    } else if (given === undefined && was !== undefined) {
      // The parent's request failed before anything landed: read our own.
      load()
    }
  },
  { immediate: true },
)
onMounted(() => {
  if (props.preloaded === undefined) load()
})
watch(() => props.patient.id, () => {
  if (props.preloaded === undefined) load()
})

const nameOf = (p: RelatedPatient | null) => fullNameOf(p) || t('Patient', 'Paciente')

// Adding: find the person, say what they are to this patient.
const adding = ref(false)
const search = ref('')
const picked = ref<RelatedPatient | null>(null)
const relation = ref<FamilyRelation>('parent')
const saving = ref(false)
const { results } = usePatientSearch<RelatedPatient>(search, { select: 'id, first_name, last_name, gender, date_of_birth, is_minor', exclude: () => [props.patient.id, ...links.value.map((l) => l.related_patient_id)] })
// Said before saving, so the desk knows what linking a child gives the parent.
const autoGuardian = computed(() => (picked.value ? automaticGuardian(relation.value, self.value, picked.value) : null))
function closeAdd() {
  adding.value = false
  search.value = ''
  results.value = []
  picked.value = null
  relation.value = 'parent'
}
async function add() {
  if (!picked.value || saving.value) return
  saving.value = true
  const saved = await link(picked.value.id, relation.value)
  saving.value = false
  if (!saved) {
    showToast(t('The family link could not be saved.', 'No se ha podido guardar el familiar.'), 'error')
    return
  }
  closeAdd()
  await load()
}
async function remove(family: FamilyLink) {
  if (!(await unlink(family))) showToast(t('The family link could not be removed.', 'No se ha podido quitar el familiar.'), 'error')
}
</script>

<template>
  <section aria-labelledby="ov-family" class="border-t border-line pt-5 first:border-t-0 first:pt-0" data-cy="patient-family">
    <div class="flex items-center justify-between gap-2">
      <h2 id="ov-family" class="text-[14px] font-medium text-ink-900">{{ t('Family', 'Familia') }}</h2>
      <UiBtn v-if="can('patients_edit') && !adding" variant="link" size="sm" data-cy="family-add" @click="adding = true">
        {{ t('Add', 'Añadir') }}
      </UiBtn>
    </div>

    <UiSkeleton v-if="loading" class="mt-3 h-4 w-40 rounded-ctlSm" />
    <ul v-else-if="links.length" class="mt-2.5 space-y-1.5">
      <li v-for="l in links" :key="l.id" data-cy="family-link">
       <div class="flex items-center gap-2 text-[13.5px]">
        <span class="w-24 shrink-0 text-[12px] text-ink-muted2">{{ relationLabel(l.relation, l.related?.gender, t) }}</span>
        <NuxtLink :to="`/patients/${l.related_patient_id}`" class="min-w-0 flex-1 truncate text-brand-text hover:underline"><span class="pii">{{ nameOf(l.related) }}</span></NuxtLink>
        <span v-if="patientAge(l.related?.date_of_birth) !== null" class="shrink-0 text-[12px] text-ink-muted">{{ t(`${patientAge(l.related?.date_of_birth)} years`, `${patientAge(l.related?.date_of_birth)} años`) }}</span>
        <UiIconBtn
          v-if="can('patients_edit')"
          icon="close"
          tone="danger"
          class="-my-1"
          :label="t(`Remove ${nameOf(l.related)} from the family`, `Quitar a ${nameOf(l.related)} de la familia`)"
          data-cy="family-remove"
          @click="remove(l)"
        />
       </div>
        <PatientsFamilyAppAccess
          v-if="l.related"
          :account-id="patient.account_id"
          :self="self"
          :related="l.related"
          :relation="l.relation"
          :links="managerLinks"
          @changed="load"
        />
      </li>
    </ul>
    <p v-else-if="!adding" class="mt-2.5 text-[13px] text-ink-faint">{{ t('No family members linked.', 'Ningún familiar vinculado.') }}</p>
    <!-- The tutor named in Datos gets nothing in the app by being named
         there; linking them here is where app access is given. -->
    <p
      v-if="!loading && patient.tutor_patient_id && !links.some((l) => l.related_patient_id === patient.tutor_patient_id)"
      class="mt-2 text-[12px] text-ink-muted"
      data-cy="family-tutor-hint"
    >
      {{ t('Their tutor is not in the family yet: add them to give them access from their own app.', 'Su tutor/a aún no está en Familia: añádelo para darle acceso desde su propia app.') }}
    </p>

    <form v-if="adding" class="mt-3 space-y-2 border-t border-line-divider pt-3" data-cy="family-form" @submit.prevent="add">
      <div v-if="picked" class="flex items-center gap-2 text-[13.5px]">
        <span class="min-w-0 flex-1 truncate text-ink-900 pii">{{ nameOf(picked) }}</span>
        <UiBtn variant="link" tone="muted" size="sm" @click="picked = null">{{ t('Change', 'Cambiar') }}</UiBtn>
      </div>
      <div v-else class="relative">
        <UiInput
          v-model="search"
          type="search"
          autocomplete="off"
          name="search"
          data-1p-ignore
          data-lpignore="true"
          :placeholder="t('Search patient by name…', 'Buscar paciente por nombre…')"
          class="w-full"
          data-cy="family-search"
        />
        <ul v-if="results.length" class="absolute z-10 mt-1 w-full rounded-ctl border border-line bg-surface py-1 shadow-popover">
          <li v-for="p in results" :key="p.id">
            <button type="button" class="block w-full px-3 py-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" data-cy="family-result" @click="picked = p; results = []"><span class="pii">{{ nameOf(p) }}</span></button>
          </li>
        </ul>
      </div>
      <label class="block text-[12px] text-ink-muted2">
        {{ picked ? t(`${picked.first_name} is ${patient.first_name}'s…`, `${picked.first_name} es … de ${patient.first_name}`) : t('Relation', 'Relación') }}
        <UiSelect v-model="relation" class="mt-1 w-full" data-cy="family-relation">
          <option v-for="r in FAMILY_RELATIONS" :key="r" :value="r">{{ relationLabel(r, picked?.gender, t) }}</option>
        </UiSelect>
      </label>
      <p v-if="autoGuardian" class="text-[12px] text-ink-muted" data-cy="family-auto-guardian-hint">
        {{ t(
          `${autoGuardian.parent.first_name} will manage ${autoGuardian.child.first_name}'s app as their guardian, with full access. You can remove it once saved.`,
          `${autoGuardian.parent.first_name} gestionará la app de ${autoGuardian.child.first_name} como tutor/a, con acceso completo. Puedes quitarlo después de guardar.`,
        ) }}
      </p>
      <div class="flex justify-end gap-2">
        <UiBtn variant="secondary" size="sm" @click="closeAdd">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn variant="primary" size="sm" :disabled="!picked || saving" data-cy="family-save" @click="add">{{ saving ? t('Saving…', 'Guardando…') : t('Add', 'Añadir') }}</UiBtn>
      </div>
    </form>
  </section>
</template>
