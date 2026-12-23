<script setup lang="ts">
import type { Tables } from '~/types/database.types'
import type { CareStop } from '~/composables/useCareStopReasons'

// Resumen: the record's log, its recalls and its tasks (canvas «Pacientes —
// lujo y simplicidad», option B, 11 Dec 2026). Who the patient is, what they
// owe, what to watch for and their plan moved to the left column
// (PatientsRecordColumn), which is on every tab; what is left here is what
// HAPPENED and what is still to DO.
//
// The column reads patient_overview and hands it down (`overview`), so this
// tab makes no request of its own for it.
const props = defineProps<{
  patient: Tables<'patients'>
  /** patient_overview, as the left column read it: null while it loads. */
  overview?: Record<string, unknown> | null
  overviewFailed?: boolean
}>()
defineEmits<{ updated: [] }>()

const route = useRoute()
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { formatShortDate } = useDates()
const { showToast } = useToast()

// -- Sub-tabs ---------------------------------------------------------------
type Sub = 'log' | 'recalls' | 'tasks'
const SUBS = computed<{ key: Sub; label: string }[]>(() => [
  { key: 'log', label: t('Log', 'Registro') },
  { key: 'recalls', label: t('Recalls', 'Recuperaciones') },
  { key: 'tasks', label: t('Tasks', 'Tareas') },
])
// In the URL (?sub=tasks), so a link can land on one.
const sub = computed<Sub>({
  get: () => (['log', 'recalls', 'tasks'].includes(route.query.sub as string) ? (route.query.sub as Sub) : 'log'),
  set: (value) => navigateTo({ path: route.path, query: { ...route.query, sub: value === 'log' ? undefined : value } }, { replace: true }),
})

type Filter = 'all' | 'visit' | 'contact' | 'note' | 'care' | 'document' | 'billing'
// «Conversation» is the thread as it was on the Communications tab -- each
// message with its delivery state, why one failed, Send again, Send by email
// instead. The tab went (11 Dec 2026) and this is where all of that lives:
// the log shows every message as a row; this shows them as the conversation.
// Not for a minor (their messages go to the tutor) nor without inbox_access,
// which stops those roles reading messages at all (0164).
const { can } = usePermission()
const offersConversation = computed(() => !props.patient.is_minor && can('inbox_access'))
const filter = ref<Filter | 'conversation'>(
  offersConversation.value && (route.query.tab === 'communications' || route.query.tab === 'messages' || route.query.view === 'conversation') ? 'conversation' : 'all',
)
const logFilter = computed<Filter>({
  get: () => (filter.value === 'conversation' ? 'all' : filter.value),
  set: (value) => (filter.value = value),
})
const timeline = ref<{ reload: (opts?: { silent?: boolean }) => void; filters: { value: Filter; label: string }[] } | null>(null)
const logFilters = ref<{ value: Filter; label: string }[]>([])
watch(timeline, (tl) => { if (tl) logFilters.value = tl.filters })
const filterOptions = computed(() => [
  ...(logFilters.value.length ? logFilters.value : [{ value: 'all' as Filter, label: t('All activity', 'Toda la actividad') }]),
  ...(offersConversation.value ? [{ value: 'conversation' as const, label: t('Conversation', 'Conversación') }] : []),
])

// -- Recuperaciones -----------------------------------------------------------
const nextAppointment = computed(() => (props.overview?.next_appointment as { starts_at: string } | null | undefined) ?? null)
const careStopPreload = computed(() => {
  const o = props.overview
  if (!o) return props.overviewFailed ? undefined : null
  const current = (o.care_stop as CareStop | null) ?? null
  const team = (o.team_members as { id: string; full_name: string }[] | undefined) ?? []
  const by = current?.recorded_by ?? null
  return {
    current,
    reasons: (o.care_stop_reasons as { id: string; name: string }[] | undefined) ?? [],
    recordedBy: by ? team.find((m) => m.id === by)?.full_name ?? null : null,
  }
})

// -- Tareas -------------------------------------------------------------------
// Only the tasks that are the signed-in person's (theirs or their role's):
// that is what staff_tasks lets anyone read, and what they can tick off.
interface TaskRow { id: string; title: string; due_at: string | null; done_at: string | null; created_at: string; team_member_id: string | null; team_members: { full_name: string } | null; account_roles: { name: string } | null }
const tasks = ref<TaskRow[]>([])
const tasksLoading = ref(true)
const tasksFailed = ref(false)
async function loadTasks() {
  const { data, error } = await supabase
    .from('staff_tasks')
    .select('id, title, due_at, done_at, created_at, team_member_id, team_members!staff_tasks_team_member_id_fkey(full_name), account_roles(name)')
    .eq('patient_id', props.patient.id)
    .order('done_at', { ascending: true, nullsFirst: true })
    .order('created_at', { ascending: false })
    .limit(100)
  tasksFailed.value = !!error
  if (!error) tasks.value = (data as unknown as TaskRow[]) ?? []
  tasksLoading.value = false
}
watch(() => props.patient.id, () => { tasksLoading.value = true; loadTasks() }, { immediate: true })
const openTasks = computed(() => tasks.value.filter((x) => !x.done_at).length)

async function toggleTask(task: TaskRow) {
  const previous = task.done_at
  task.done_at = previous ? null : new Date().toISOString()
  const { data, error } = await supabase.from('staff_tasks').update({ done_at: task.done_at }).eq('id', task.id).select('id')
  if (error || !data?.length) {
    task.done_at = previous
    showToast(t("Couldn't change the task.", 'No se ha podido cambiar la tarea.'), 'error')
  }
}

const adding = ref(false)
const saving = ref(false)
const newTitle = ref('')
const newDue = ref('')
const newAssignee = ref('')
const team = computed(() => ((props.overview?.team_members as { id: string; full_name: string }[] | undefined) ?? []).slice().sort((a, b) => a.full_name.localeCompare(b.full_name)))
const assigneeOptions = computed(() => {
  const me = store.teamMember?.id
  const list = team.value.map((m) => ({ value: m.id, label: m.id === me ? t(`${m.full_name} (you)`, `${m.full_name} (tú)`) : m.full_name }))
  if (me && !list.some((o) => o.value === me)) list.unshift({ value: me, label: t('Me', 'Yo') })
  return list
})
function startAdding() {
  sub.value = 'tasks'
  newTitle.value = ''
  newDue.value = ''
  newAssignee.value = store.teamMember?.id ?? ''
  adding.value = true
}
async function saveTask() {
  const title = newTitle.value.trim()
  if (!title || !newAssignee.value || saving.value) return
  saving.value = true
  try {
    const { error } = await supabase.from('staff_tasks').insert({
      account_id: props.patient.account_id,
      patient_id: props.patient.id,
      team_member_id: newAssignee.value,
      title,
      // The day, at the clinic's start of it: a task is due on a day.
      due_at: newDue.value ? new Date(`${newDue.value}T09:00:00`).toISOString() : null,
    })
    if (error) {
      showToast(t("Couldn't add the task.", 'No se ha podido añadir la tarea.'), 'error')
      return
    }
    adding.value = false
    showToast(newAssignee.value === store.teamMember?.id ? t('Task added', 'Tarea añadida') : t('Task added. It is theirs to see.', 'Tarea añadida. La verá quien la tiene.'))
    await loadTasks()
  } finally {
    saving.value = false
  }
}
function taskMeta(task: TaskRow) {
  const parts: string[] = []
  if (task.due_at) parts.push(t(`due ${formatShortDate(task.due_at)}`, `para el ${formatShortDate(task.due_at)}`))
  const who = task.team_members?.full_name ?? task.account_roles?.name
  if (who) parts.push(who)
  return parts.join(' · ')
}
const overdue = (task: TaskRow) => !task.done_at && !!task.due_at && new Date(task.due_at).getTime() < Date.now()

defineExpose({ reload: () => { timeline.value?.reload({ silent: true }); loadTasks() } })
</script>

<template>
  <div data-cy="patient-summary">
    <div class="flex flex-wrap items-center gap-x-6 gap-y-2 pb-1">
      <div v-glide role="tablist" class="flex flex-1 gap-5" :aria-label="t('Summary', 'Resumen')">
        <button
          v-for="s in SUBS"
          :key="s.key"
          type="button"
          role="tab"
          :aria-selected="sub === s.key"
          class="h-9 text-[14px] outline-none focus-visible:shadow-focus"
          :class="sub === s.key ? 'text-ink-900' : 'text-ink-muted2 hover:text-ink-900'"
          :data-cy="`summary-sub-${s.key}`"
          @click="sub = s.key"
        >
          {{ s.label }}<span v-if="s.key === 'tasks' && openTasks" class="ml-1 tabular-nums text-ink-muted2">{{ openTasks }}</span>
        </button>
      </div>
      <UiTextSelect v-if="sub === 'log'" v-model="filter" :options="filterOptions" default-value="all" :aria-label="t('Show', 'Mostrar')" data-cy="timeline-filter" />
      <UiBtn variant="primary" :title="t('Add a task', 'Añadir una tarea')" data-cy="summary-add" @click="startAdding">{{ t('Add', 'Añadir') }}</UiBtn>
    </div>

    <template v-if="sub === 'log'">
      <LazyPatientsCommunicationsTab
        v-if="filter === 'conversation'"
        class="pt-3"
        :patient-id="patient.id"
        :first-name="patient.first_name"
        :preferred-language="patient.preferred_language"
        :can-contact="!patient.is_minor"
        :do-not-contact="patient.do_not_contact"
      />
      <PatientsActivityTimeline v-else ref="timeline" v-model:filter="logFilter" :patient-id="patient.id" />
    </template>

    <section v-else-if="sub === 'recalls'" class="pt-2" data-cy="summary-recalls">
      <p class="border-b border-line-divider py-3 text-[14px]">
        <template v-if="overviewFailed"><span class="text-ink-muted2">{{ t("Couldn't load their appointments.", 'No se han podido cargar sus citas.') }}</span></template>
        <template v-else-if="!overview"><UiSkeleton class="h-3.5 w-48 rounded-ctlSm" /></template>
        <template v-else-if="nextAppointment"><span class="text-ink-900">{{ t('Booked: nothing to recover.', 'Tiene cita: nada que recuperar.') }}</span></template>
        <template v-else>
          <span class="text-ink-900">{{ t('No future appointment.', 'Sin cita futura.') }}</span>
          <NuxtLink to="/recalls" class="ml-2 text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-700">{{ t('Open Recalls', 'Abrir Recuperaciones') }}</NuxtLink>
        </template>
      </p>
      <div class="border-b border-line-divider py-[18px] empty:hidden">
        <PatientsCareStopCard v-if="overview" :patient="patient" :booked="!!nextAppointment" :preloaded="careStopPreload" />
      </div>
      <h3 class="pt-[18px] text-[14px] font-medium text-ink-900">{{ t('Calls and recall messages', 'Llamadas y mensajes de recuperación') }}</h3>
      <PatientsActivityTimeline filter="recall" :patient-id="patient.id" />
    </section>

    <section v-else class="pt-2" data-cy="summary-tasks">
      <form v-if="adding" class="flex flex-wrap items-end gap-3 border-b border-line-divider py-4" data-cy="task-form" @submit.prevent="saveTask">
        <label class="flex min-w-[220px] flex-1 flex-col gap-1 text-[12.5px] text-ink-muted2">
          {{ t('Task', 'Tarea') }}
          <input v-model="newTitle" class="h-9 rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-900 outline-none focus:border-ink-900" :placeholder="t('Call to confirm the report', 'Llamar para confirmar el informe')" data-cy="task-title" autofocus maxlength="200" />
        </label>
        <label class="flex flex-col gap-1 text-[12.5px] text-ink-muted2">
          {{ t('For', 'Para') }}
          <select v-model="newAssignee" class="h-9 rounded-ctl border border-line-control bg-surface px-2 text-[14px] text-ink-900 outline-none focus:border-ink-900" data-cy="task-assignee">
            <option v-for="o in assigneeOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1 text-[12.5px] text-ink-muted2">
          {{ t('Due', 'Fecha') }}
          <input v-model="newDue" type="date" class="h-9 rounded-ctl border border-line-control bg-surface px-2 text-[14px] text-ink-900 outline-none focus:border-ink-900" data-cy="task-due" />
        </label>
        <div class="flex gap-2">
          <UiBtn type="button" @click="adding = false">{{ t('Cancel', 'Cancelar') }}</UiBtn>
          <UiBtn variant="primary" type="submit" :disabled="!newTitle.trim() || !newAssignee || saving" data-cy="task-save">{{ saving ? t('Saving…', 'Guardando…') : t('Add task', 'Añadir tarea') }}</UiBtn>
        </div>
      </form>

      <div v-if="tasksLoading" class="space-y-4 pt-4"><UiSkeleton v-for="i in 3" :key="i" class="h-3.5 w-full rounded-ctlSm" /></div>
      <p v-else-if="tasksFailed" class="py-6 text-[13.5px] text-ink-muted2">
        {{ t("Couldn't load the tasks.", 'No se han podido cargar las tareas.') }}
        <button type="button" class="underline decoration-line-control underline-offset-[3px]" @click="loadTasks">{{ t('Try again', 'Reintentar') }}</button>
      </p>
      <p v-else-if="!tasks.length && !adding" class="py-6 text-[13.5px] text-ink-muted2">{{ t('No tasks of yours for this patient.', 'No tienes tareas con este paciente.') }}</p>
      <ul v-else>
        <li v-for="task in tasks" :key="task.id" class="flex items-start gap-3 border-b border-line-divider py-3" data-cy="task-row">
          <input
            type="checkbox"
            class="mt-[3px] h-4 w-4 shrink-0 accent-ink-900"
            :checked="!!task.done_at"
            :aria-label="task.done_at ? t('Mark as not done', 'Marcar como pendiente') : t('Mark as done', 'Marcar como hecha')"
            data-cy="task-done"
            @change="toggleTask(task)"
          />
          <div class="min-w-0 flex-1">
            <p class="break-words text-[14px]" :class="task.done_at ? 'text-ink-muted2 line-through' : 'text-ink-900'">{{ task.title }}</p>
            <p v-if="taskMeta(task)" class="text-[12.5px]" :class="overdue(task) ? 'text-danger-text' : 'text-ink-muted2'">{{ taskMeta(task) }}</p>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>
