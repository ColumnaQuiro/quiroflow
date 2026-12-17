<script setup lang="ts">
// Settings › Recuperaciones: who a patient is assigned to when they land on
// the Recalls list and nobody has picked anyone yet (accounts.
// recall_assignee_default, 20261022185125). PracticeHub calls it "Unassigned
// Recall Assignation". Applied by the recall_candidates view when it is read,
// so changing it moves every recall nobody has assigned by hand, at once, and
// none that somebody has.
//
// One row with a dropdown (canvas «Ajustes 9 · Captación», 17 Dec 2026), and
// a second one for the person when «Una persona» is chosen. Saved on each
// change; the page's «Guardado» says so.

type Mode = 'practitioner' | 'nobody' | 'member'

const emit = defineEmits<{ state: ['saving' | 'saved' | 'error'] }>()
const supabase = useSupabaseClient()
const teamDir = useTeamDirectory()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const mode = ref<Mode>('nobody')
const memberId = ref('')
const members = ref<{ id: string; full_name: string }[]>([])
const loading = ref(true)
const saving = ref(false)

onMounted(async () => {
  const [{ data: account }, { data: team }] = await Promise.all([
    supabase.from('accounts').select('recall_assignee_default, recall_assignee_member_id').eq('id', store.accountId!).single(),
    teamDir.read('active'),
  ])
  members.value = team ?? []
  mode.value = (account?.recall_assignee_default as Mode | undefined) ?? 'nobody'
  // A colleague who has since left reads as not chosen yet.
  memberId.value = members.value.some((m) => m.id === account?.recall_assignee_member_id) ? account!.recall_assignee_member_id! : ''
  loading.value = false
})

async function save() {
  // "One person" with nobody chosen yet waits for the choice.
  if (mode.value === 'member' && !memberId.value) return
  saving.value = true
  emit('state', 'saving')
  const { data, error } = await supabase
    .from('accounts')
    .update({ recall_assignee_default: mode.value, recall_assignee_member_id: mode.value === 'member' ? memberId.value : null })
    .eq('id', store.accountId!)
    .select('id')
  saving.value = false
  if (error || !data?.length) {
    emit('state', 'error')
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return
  }
  emit('state', 'saved')
}

const options = computed(() => [
  { value: 'practitioner' as const, label: t('Their practitioner', 'Su profesional') },
  { value: 'nobody' as const, label: t('Nobody', 'Nadie') },
  { value: 'member' as const, label: t('One person', 'Una persona') },
])
const { row, labelCol, inputClass } = useSettingsAppStyles()
</script>

<template>
  <section :aria-label="t('Who follows up new recalls', 'Quién sigue a los nuevos')" class="border-b border-line-row" data-cy="recall-assignee-settings" :data-ready="loading ? undefined : 'true'">
    <div :class="row">
      <div :class="labelCol">
        <span class="flex items-center gap-1">
          <label for="recall-assignee-default">{{ t('Who follows up new recalls', 'Quién sigue a los nuevos') }}</label>
          <UiInfoTip
            :text="
              t(
                'When a patient joins Recalls and nobody has assigned them yet. Their practitioner: the patient’s usual one; patients with none stay unassigned. Nobody: they wait unassigned and whoever takes one picks it up. One person: all of them to the same person, say reception. Assigning someone by hand always wins.',
                'Cuando un paciente entra en Recuperaciones y nadie lo ha asignado todavía. Su profesional: el habitual del paciente; los que no tienen quedan sin asignar. Nadie: esperan sin asignar y quien coge uno se lo asigna. Una persona: todos a la misma, por ejemplo recepción. Asignarlo a mano siempre prevalece.',
              )
            "
          />
        </span>
      </div>
      <UiSkeleton v-if="loading" class="h-9 w-[240px] rounded-ctl" />
      <select v-else id="recall-assignee-default" v-model="mode" data-cy="recall-assignee-default" :disabled="saving" :class="[inputClass, 'w-[240px]']" @change="save">
        <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
    </div>
    <div v-if="!loading && mode === 'member'" :class="row">
      <div :class="labelCol"><label for="recall-assignee-member">{{ t('Person', 'Persona') }}</label></div>
      <select id="recall-assignee-member" v-model="memberId" data-cy="recall-assignee-member" :disabled="saving" :class="[inputClass, 'w-[240px]']" @change="save">
        <option value="" disabled>{{ t('Choose someone…', 'Elige a alguien…') }}</option>
        <option v-for="m in members" :key="m.id" :value="m.id">{{ m.full_name }}</option>
      </select>
    </div>
  </section>
</template>
