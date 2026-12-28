<script setup lang="ts">
// "Nueva tarea": what, for whom, about which patient (if any) and when.
const emit = defineEmits<{ done: [] }>()
const t = useT()
const bell = useBell()
const { people, roleOptions, loadAssignees } = useTaskAssignees()

const title = ref('')
const to = ref(`member:${bell.me.value}`)
const day = ref('')
const time = ref('')
const saving = ref(false)
onMounted(loadAssignees)

const patient = ref<{ id: string; first_name: string; last_name: string | null } | null>(null)
const patientQuery = ref('')
const { results } = usePatientSearch(patientQuery, { activeOnly: true, limit: 5 })
function choose(p: { id: string; first_name: string; last_name: string | null }) {
  patient.value = p
  patientQuery.value = ''
}

const forRole = computed(() => roleOptions.value.find((r) => r.value === to.value)?.label ?? '')
const forOther = computed(() => (to.value.startsWith('member:') && to.value !== `member:${bell.me.value}` ? people.value.find((p) => p.value === to.value)?.label ?? '' : ''))

async function save() {
  if (!title.value.trim() || saving.value) return
  saving.value = true
  const ok = await bell.create({
    title: title.value,
    to: to.value,
    patientId: patient.value?.id ?? null,
    // A day with no hour is the start of it, as a patient's Tareas writes it.
    due: day.value ? new Date(`${day.value}T${time.value || '09:00'}:00`) : null,
  })
  saving.value = false
  if (ok) emit('done')
}
</script>

<template>
  <form class="flex flex-col gap-4" data-cy="bell-task-form" @submit.prevent="save">
    <UiField :label="t('What has to be done', 'Qué hay que hacer')">
      <UiInput v-model="title" class="w-full" required maxlength="300" autocomplete="off" data-cy="bell-task-title-input" />
    </UiField>
    <UiField :label="t('For', 'Para')">
      <UiSelect v-model="to" class="w-full" data-cy="bell-task-for">
        <optgroup :label="t('People', 'Personas')"><option v-for="o in people" :key="o.value" :value="o.value">{{ o.label }}</option></optgroup>
        <optgroup v-if="roleOptions.length" :label="t('Everyone in a role', 'Todo un rol')"><option v-for="o in roleOptions" :key="o.value" :value="o.value">{{ o.label }}</option></optgroup>
      </UiSelect>
    </UiField>
    <UiField :label="t('Patient (optional)', 'Paciente (opcional)')">
      <div v-if="patient" class="flex items-center justify-between gap-3">
        <span class="pii min-w-0 truncate text-[14px] text-ink-900" data-cy="bell-task-patient">{{ fullNameOf(patient) }}</span>
        <UiBtn size="sm" variant="ghost" @click="patient = null">{{ t('Remove', 'Quitar') }}</UiBtn>
      </div>
      <template v-else>
        <UiInput v-model="patientQuery" type="search" class="w-full" autocomplete="off" :placeholder="t('Search by name', 'Buscar por nombre')" data-cy="bell-task-patient-search" />
        <ul v-if="patientQuery.trim() && results.length" class="mt-1">
          <li v-for="p in results" :key="p.id">
            <button type="button" class="pii block w-full truncate rounded-ctl px-3 py-2 text-left text-[13.5px] text-ink-700 hover:bg-surface-subtle touch:py-3" data-cy="bell-task-patient-result" @click="choose(p)">{{ fullNameOf(p) }}</button>
          </li>
        </ul>
      </template>
    </UiField>
    <div class="grid grid-cols-2 gap-3">
      <UiField :label="t('Day (optional)', 'Día (opcional)')"><UiInput v-model="day" type="date" class="w-full" data-cy="bell-task-day" /></UiField>
      <UiField :label="t('Time', 'Hora')"><UiInput v-model="time" type="time" class="w-full" :disabled="!day" data-cy="bell-task-time" /></UiField>
    </div>
    <p v-if="forRole" class="text-[13px] text-ink-muted">{{ t(`Everyone in ${forRole} gets it. When somebody does it, it goes from the others’ lists and you are told.`, `Le sale a todo el rol ${forRole}. Cuando alguien la hace, desaparece para los demás y a ti te llega un aviso.`) }}</p>
    <p v-else-if="forOther" class="text-[13px] text-ink-muted">{{ t('You are told when it is done.', 'Cuando la haga, te llega un aviso.') }}</p>
    <div class="flex justify-end pb-1"><UiBtn type="submit" variant="primary" :disabled="!title.trim()" :loading="saving" data-cy="bell-task-save">{{ t('Create task', 'Crear tarea') }}</UiBtn></div>
  </form>
</template>
