<script setup lang="ts">
import { absenceTitle, correctionDetail, correctionTitle, kindLabel, noticeTarget, taskTarget, taskWhen, whenLabel, type BellAbsence, type BellCorrection, type BellNotice, type BellRow, type BellTarget, type BellTask } from '../../utils/bellTasks'

// The two lists behind the bell, the same in the web's side panel and on the
// app's screen: "Por hacer" (what the bell counts) and "Avisos" (to read).
// `app` is the phone: bigger text, and what a mouse shows on hover is there.
// `privacy` is the app's own switch; the web's blurs every `.pii` by itself.
//
// It draws and edits; opening something, the ⋯ menu and the new-task form
// belong to whoever holds it, because each front end has its own.
const props = withDefaults(defineProps<{ app?: boolean; privacy?: boolean }>(), { app: false, privacy: false })
const emit = defineEmits<{ go: [target: BellTarget]; menu: [tasks: BellTask[], at: HTMLElement]; create: []; close: [] }>()
const t = useT()
const bell = useBell()
const { timeZone } = useAccountTimeZone()
const { tab, counts, loaded, failed, clock, rows, old, oldRows, absences, corrections, claims, recalls, noticeRows, nothingToDo, current, undo } = bell

const folded = (n: number) => t(`${n} tasks`, `${n} tareas`)

// Groups open one at a time or several; what is open is not remembered.
const opened = ref(new Set<string>())
function unfold(key: string) {
  const next = new Set(opened.value)
  if (!next.delete(key)) next.add(key)
  opened.value = next
}
// A row on its own, or a group and, unfolded, the ones in it.
interface Line { key: string; row: BellRow; title: string; tasks: BellTask[]; group: boolean; child: boolean }
function linesOf(list: BellRow[]): Line[] {
  return list.flatMap((row) => {
    const group = row.tasks.length > 1
    const head: Line = { key: row.key, row, title: row.title, tasks: row.tasks, group, child: false }
    if (!group || !opened.value.has(row.key)) return [head]
    return [head, ...row.tasks.map((task) => ({ key: task.id, row, title: bell.titleOf(task), tasks: [task], group: false, child: true }))]
  })
}
const lines = computed(() => linesOf(rows.value))

const isDone = (tasks: BellTask[]) => tasks.every((x) => x.done_at)
const ids = (tasks: BellTask[]) => tasks.map((x) => x.id)
function open(line: Line) {
  if (selecting.value) return pick(line.tasks)
  if (line.group) return unfold(line.key)
  const target = taskTarget(line.tasks[0]!)
  if (target) emit('go', target)
}
function mark(line: Line) {
  if (selecting.value) pick(line.tasks)
  else if (isDone(line.tasks)) bell.setDone(ids(line.tasks), false)
  else bell.setDone(ids(line.tasks.filter((x) => !x.done_at)), true)
}

// ---------------------------------------------------------------- selecting
const selecting = ref(false)
const picked = ref(new Set<string>())
const pickable = computed(() => current.value.filter((x) => !x.done_at))
const pickedIds = computed(() => pickable.value.filter((x) => picked.value.has(x.id)).map((x) => x.id))
const isPicked = (tasks: BellTask[]) => tasks.every((x) => picked.value.has(x.id))
function pick(tasks: BellTask[]) {
  const next = new Set(picked.value)
  const all = isPicked(tasks)
  for (const x of tasks) if (all) next.delete(x.id)
  else next.add(x.id)
  picked.value = next
}
function pickAll() {
  picked.value = pickedIds.value.length === pickable.value.length ? new Set() : new Set(ids(pickable.value))
}
function stopSelecting() {
  selecting.value = false
  picked.value = new Set()
}
async function forPicked(what: 'done' | 'remove') {
  const list = pickedIds.value
  if (!list.length) return
  stopSelecting()
  if (what === 'done') await bell.setDone(list, true)
  else await bell.remove(list)
}
watch(tab, stopSelecting)

// ----------------------------------------------------------------- absences
const deciding = ref<string | null>(null)
const { showToast } = useToast()
async function decide(a: BellAbsence, approve: boolean) {
  deciding.value = a.id
  const visits = await bell.decideAbsence(a.id, approve)
  deciding.value = null
  if (visits === null) return
  if (approve && visits > 0) showToast(t(`Approved. They have ${visits} visits booked those days.`, `Aprobado. Tiene ${visits} citas esos días.`), 'info', 8000)
  else showToast(approve ? t('Approved', 'Aprobado') : t('Not approved', 'Rechazado'))
}

async function decideCorrection(c: BellCorrection, approve: boolean) {
  deciding.value = c.id
  const ok = await bell.decideCorrection(c.id, approve)
  deciding.value = null
  if (ok) showToast(approve ? t('Approved', 'Aprobado') : t('Not approved', 'Rechazado'))
}

function openNotice(n: BellNotice) {
  if (!n.read_at) bell.readNotices([n.id])
  const target = noticeTarget(n)
  if (target) emit('go', target)
}

const oldest = (tasks: BellTask[]) =>
  new Date(Math.min(...tasks.map((x) => Date.parse(x.created_at)))).toLocaleDateString(clock.value.locale, { day: 'numeric', month: 'long' })

const TABS = computed(() => [
  { value: 'todo' as const, label: t('To do', 'Por hacer') },
  { value: 'notices' as const, label: t('Notices', 'Avisos') },
])
const titleSize = computed(() => (props.app ? 'text-[15.5px]' : 'text-[13.5px]'))
const metaSize = computed(() => (props.app ? 'text-[13.5px]' : 'text-[12.5px]'))
const pad = computed(() => (props.app ? 'px-5 py-3.5' : 'px-5 py-3'))
const small = computed(() => ['shrink-0 rounded-ctl px-2 text-ink-700 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40', props.app ? 'h-11 text-[14.5px]' : 'h-8 text-[13px] touch:h-11'])
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col" data-cy="bell-lists">
    <div class="flex shrink-0 items-center gap-5 border-b border-line pl-5 pr-3" role="tablist" :aria-label="t('Tasks and notices', 'Tareas y avisos')">
      <button
        v-for="x in TABS"
        :key="x.value"
        type="button"
        role="tab"
        :aria-selected="tab === x.value"
        :data-cy="`bell-tab-${x.value}`"
        class="-mb-px flex h-12 items-center gap-1.5 border-b-2"
        :class="[titleSize, tab === x.value ? 'border-brand font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900']"
        @click="tab = x.value"
      >
        {{ x.label }}
        <span v-if="x.value === 'todo' && counts.todo" class="font-normal tabular-nums text-ink-muted">{{ counts.todo }}</span>
        <span v-if="x.value === 'notices' && counts.unread" class="h-1.5 w-1.5 rounded-full bg-brand"><span class="sr-only">{{ t('unread', 'sin leer') }}</span></span>
      </button>
      <span class="flex-1" />
      <UiIconBtn v-if="!app" size="md" icon="close" :label="t('Close', 'Cerrar')" data-cy="bell-close" @click="emit('close')" />
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto" role="tabpanel">
      <div v-if="!loaded" class="space-y-5 px-5 py-4" aria-busy="true">
        <div v-for="i in 4" :key="i" class="flex gap-3">
          <UiSkeleton class="h-[18px] w-[18px] shrink-0 rounded-full" />
          <div class="flex-1 space-y-1.5"><UiSkeleton class="h-3.5 w-3/4 rounded-ctlSm" /><UiSkeleton class="h-3 w-1/4 rounded-ctlSm" /></div>
        </div>
      </div>

      <template v-else>
        <div v-if="failed" class="flex items-center justify-between gap-3 border-b border-line px-5 py-3" :class="metaSize" role="alert">
          <span class="text-ink-700">{{ t('Part of this could not load.', 'No se ha podido cargar una parte.') }}</span>
          <UiBtn variant="link" tone="ink" size="sm" @click="bell.load()">{{ t('Try again', 'Reintentar') }}</UiBtn>
        </div>

        <!-- Por hacer -->
        <template v-if="tab === 'todo'">
          <p v-if="nothingToDo && !failed" class="px-5 py-16 text-center text-ink-muted" :class="titleSize" data-cy="bell-all-done">{{ t('All done', 'Todo al día') }}</p>

          <ul>
            <li v-for="a in absences" :key="a.id" class="flex gap-3 border-b border-line-row" :class="pad" data-cy="bell-absence">
              <BellIcon name="absence" :size="18" :stroke="1.6" class="mt-px text-ink-muted" />
              <div class="min-w-0 flex-1">
                <p class="text-ink-900" :class="titleSize">{{ absenceTitle(a, clock.locale, t) }}</p>
                <p class="mt-0.5 text-ink-muted" :class="metaSize">{{ kindLabel('absence', t) }}</p>
                <div class="mt-2.5 flex flex-wrap items-center gap-2">
                  <UiBtn size="sm" :disabled="deciding === a.id" data-cy="bell-absence-approve" @click="decide(a, true)">{{ t('Approve', 'Aprobar') }}</UiBtn>
                  <UiBtn size="sm" :disabled="deciding === a.id" data-cy="bell-absence-reject" @click="decide(a, false)">{{ t('Reject', 'Rechazar') }}</UiBtn>
                  <UiBtn size="sm" variant="ghost" data-cy="bell-absence-visits" @click="emit('go', { type: 'calendar', date: a.starts_on, practitionerId: a.team_member_id })">{{ t('See visits', 'Ver citas') }}</UiBtn>
                </div>
              </div>
              <span class="shrink-0 tabular-nums text-ink-muted" :class="metaSize">{{ whenLabel(a.requested_at, clock, t) }}</span>
            </li>

            <li v-for="c in corrections" :key="c.id" class="flex gap-3 border-b border-line-row" :class="pad" data-cy="bell-correction">
              <BellIcon name="clocking" :size="18" :stroke="1.6" class="mt-px text-ink-muted" />
              <div class="min-w-0 flex-1">
                <button type="button" class="block w-full text-left" @click="emit('go', { type: 'jornada' })">
                  <span class="block break-words text-ink-900" :class="titleSize">{{ correctionTitle(c, t) }}</span>
                  <span class="mt-0.5 block break-words text-ink-muted" :class="metaSize">{{ correctionDetail(c, timeZone, clock.locale, t) }}</span>
                </button>
                <div class="mt-2.5 flex flex-wrap items-center gap-2">
                  <UiBtn size="sm" :disabled="deciding === c.id" data-cy="bell-correction-approve" @click="decideCorrection(c, true)">{{ c.proposed_by ? t('Accept', 'Aceptar') : t('Approve', 'Aprobar') }}</UiBtn>
                  <UiBtn size="sm" :disabled="deciding === c.id" data-cy="bell-correction-reject" @click="decideCorrection(c, false)">{{ t('Reject', 'Rechazar') }}</UiBtn>
                </div>
              </div>
              <span class="shrink-0 tabular-nums text-ink-muted" :class="metaSize">{{ whenLabel(c.requested_at, clock, t) }}</span>
            </li>

            <li v-for="c in claims" :key="c.id" class="flex gap-3 border-b border-line-row" :class="pad" data-cy="bell-own-claim">
              <BellIcon name="own" :size="18" :stroke="1.6" class="mt-px text-ink-muted" />
              <div class="min-w-0 flex-1">
                <button type="button" class="block w-full text-left" data-cy="bell-own-open" @click="emit('go', { type: 'patient', id: c.patientId })">
                  <span class="pii block break-words text-ink-900" :class="[titleSize, privacy ? 'select-none blur-sm' : '']">{{ c.title }}</span>
                  <span class="mt-0.5 block text-ink-muted" :class="metaSize">{{ kindLabel('own', t) }}</span>
                </button>
                <PatientsOwnClaimActions class="mt-2.5" plain :patient-id="c.patientId" @decided="bell.claimDecided(c.patientId)" />
              </div>
              <span class="shrink-0 tabular-nums text-ink-muted" :class="metaSize">{{ whenLabel(c.at, clock, t) }}</span>
            </li>

            <li v-if="recalls" class="border-b border-line-row" data-cy="bell-recalls">
              <button type="button" class="flex w-full gap-3 text-left hover:bg-surface-subtle" :class="pad" @click="emit('go', { type: 'recalls' })">
                <BellIcon name="recalls" :size="18" :stroke="1.6" class="mt-px text-ink-muted" />
                <span class="min-w-0 flex-1">
                  <span class="block text-ink-900" :class="titleSize">{{ recalls === 1 ? t('A patient was assigned to you to bring back', 'Te han asignado un paciente para recuperar') : t(`${recalls} patients were assigned to you to bring back`, `Te han asignado ${recalls} pacientes para recuperar`) }}</span>
                  <span class="mt-0.5 block text-ink-muted" :class="metaSize">{{ kindLabel('recalls', t) }}</span>
                </span>
              </button>
            </li>

            <li
              v-for="line in lines"
              :key="line.key"
              class="group/row flex gap-3 border-b border-line-row"
              :class="[pad, line.child ? 'pl-[50px]' : '', selecting && isPicked(line.tasks) ? 'bg-surface-subtle' : '']"
              data-cy="bell-task"
              :data-group="line.group || undefined"
            >
              <button
                type="button"
                class="relative mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center touch:after:absolute touch:after:-inset-3 touch:after:content-['']"
                :class="[
                  selecting ? 'rounded-[5px]' : 'rounded-full',
                  selecting
                    ? isPicked(line.tasks) ? 'bg-ink-900 text-surface' : 'border-[1.5px] border-line-control'
                    : isDone(line.tasks) ? 'bg-surface-subtle2 text-ink-900' : 'border-[1.5px] border-line-control hover:border-ink-muted2',
                ]"
                :role="selecting ? 'checkbox' : undefined"
                :aria-checked="selecting ? isPicked(line.tasks) : undefined"
                :title="selecting ? undefined : isDone(line.tasks) ? t('Mark as not done', 'Marcar como pendiente') : line.group ? t('Mark them all as done', 'Marcar todas como hechas') : t('Mark as done', 'Marcar como hecha')"
                :aria-label="`${selecting ? t('Select', 'Seleccionar') : isDone(line.tasks) ? t('Mark as not done', 'Marcar como pendiente') : line.group ? t('Mark them all as done', 'Marcar todas como hechas') : t('Mark as done', 'Marcar como hecha')}: ${line.title}`"
                data-cy="bell-task-toggle"
                @click="mark(line)"
              >
                <svg v-if="selecting ? isPicked(line.tasks) : isDone(line.tasks)" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2l2.4 2.4 4.6-5.2" /></svg>
              </button>
              <button type="button" class="min-w-0 flex-1 text-left" :aria-expanded="line.group ? opened.has(line.key) : undefined" data-cy="bell-task-open" @click="open(line)">
                <span class="block break-words" :class="[titleSize, line.group ? '' : 'pii', privacy && !line.group ? 'select-none blur-sm' : '', isDone(line.tasks) ? 'text-ink-faint line-through' : 'text-ink-900']" data-cy="bell-task-title">{{ line.title }}</span>
                <span v-if="!line.child" class="mt-0.5 flex items-center gap-1.5 text-ink-muted" :class="metaSize" data-cy="bell-task-kind"><BellIcon :name="line.row.kind" />{{ kindLabel(line.row.kind, t) }}</span>
              </button>
              <!-- The time; under the mouse, what can be done instead. A
              phone has no hover: the time and the ⋯ side by side. -->
              <span class="relative flex shrink-0 items-start justify-end gap-1 self-start tabular-nums text-ink-muted" :class="metaSize">
                <span class="whitespace-nowrap" :class="selecting ? '' : 'group-focus-within/row:opacity-0 group-hover/row:opacity-0 touch:!opacity-100'">{{ line.group ? line.tasks.length : taskWhen(line.tasks[0]!, clock, t) }}</span>
                <span v-if="!selecting" class="absolute -right-1.5 -top-1 flex bg-surface opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 touch:static touch:-my-2.5 touch:-mr-3 touch:bg-transparent touch:opacity-100">
                  <UiIconBtn icon="trash" class="text-ink-500 touch:hidden" data-tip :title="t('Delete', 'Borrar')" :label="`${t('Delete', 'Borrar')}: ${line.title}`" data-cy="bell-task-delete" @click="bell.remove(ids(line.tasks))" />
                  <UiIconBtn icon="more" class="text-ink-500" data-tip :title="t('More', 'Más')" :label="t(`More for ${line.title}`, `Más de ${line.title}`)" aria-haspopup="menu" data-cy="bell-task-more" @click="emit('menu', line.tasks, $event.currentTarget as HTMLElement)" />
                </span>
                <svg v-if="line.group" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="mt-0.5 transition-transform" :class="[opened.has(line.key) ? 'rotate-90' : '', selecting ? '' : 'group-focus-within/row:opacity-0 group-hover/row:opacity-0 touch:!opacity-100']" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </span>
            </li>
          </ul>

          <!-- What nobody has touched for a month: out of the count, in one go -->
          <section v-if="old.length && !selecting" data-cy="bell-old">
            <div class="px-5 pb-2 pt-7">
              <h3 class="font-medium text-ink-900" :class="titleSize">{{ old.length === 1 ? t('One task is over a month old', 'Tienes una tarea de hace más de un mes') : t(`${old.length} tasks are over a month old`, `Tienes ${old.length} tareas de hace más de un mes`) }}</h3>
              <p class="mt-0.5 text-ink-muted" :class="metaSize">{{ t('The bell does not count them. Close them, or put them off to have them back in your list.', 'No cuentan en la campana. Ciérralas, o posponlas para que vuelvan a tu lista.') }}</p>
            </div>
            <ul>
              <template v-for="row in oldRows" :key="row.key">
                <li class="flex items-start gap-3 border-b border-line-row" :class="pad" data-cy="bell-old-group">
                  <button type="button" class="min-w-0 flex-1 text-left" :aria-expanded="opened.has(row.key)" @click="unfold(row.key)">
                    <span class="block break-words text-ink-900" :class="titleSize">{{ row.title }}</span>
                    <span class="mt-0.5 block text-ink-muted" :class="metaSize">{{ row.tasks.length === 1 ? t(`From ${oldest(row.tasks)}`, `Del ${oldest(row.tasks)}`) : t(`${folded(row.tasks.length)}, the oldest from ${oldest(row.tasks)}`, `${folded(row.tasks.length)}, la más antigua del ${oldest(row.tasks)}`) }}</span>
                  </button>
                  <UiBtn size="sm" data-cy="bell-old-close" @click="bell.remove(ids(row.tasks), true)">{{ row.tasks.length === 1 ? t('Close', 'Cerrar') : t('Close all', 'Cerrar todas') }}</UiBtn>
                </li>
                <template v-if="opened.has(row.key)">
                  <li v-for="task in row.tasks" :key="task.id" class="flex items-start gap-3 border-b border-line-row pl-9" :class="pad" data-cy="bell-old-task">
                    <button type="button" class="pii min-w-0 flex-1 break-words text-left text-ink-900" :class="[titleSize, privacy ? 'select-none blur-sm' : '']" @click="taskTarget(task) && emit('go', taskTarget(task)!)">{{ bell.titleOf(task) }}</button>
                    <span class="shrink-0 tabular-nums text-ink-muted" :class="metaSize">{{ whenLabel(task.created_at, clock, t) }}</span>
                    <UiIconBtn icon="more" class="-my-1 text-ink-500 touch:-my-2.5" data-tip :title="t('More', 'Más')" :label="t(`More for ${bell.titleOf(task)}`, `Más de ${bell.titleOf(task)}`)" aria-haspopup="menu" @click="emit('menu', [task], $event.currentTarget as HTMLElement)" />
                  </li>
                </template>
              </template>
            </ul>
          </section>
        </template>

        <!-- Avisos -->
        <template v-else>
          <p v-if="!noticeRows.length && !failed" class="px-5 py-16 text-center text-ink-muted" :class="titleSize" data-cy="bell-no-notices">{{ t('No notices', 'No hay avisos') }}</p>
          <ul>
            <li v-for="n in noticeRows" :key="n.id" class="group/row flex gap-3 border-b border-line-row" :class="pad" data-cy="bell-notice" :data-unread="!n.read_at || undefined">
              <BellIcon :name="n.icon" :size="18" :stroke="1.6" class="mt-px text-ink-muted" />
              <button type="button" class="min-w-0 flex-1 text-left" @click="openNotice(n)">
                <span class="pii block break-words text-ink-900" :class="[titleSize, privacy ? 'select-none blur-sm' : '', n.read_at ? '' : 'font-medium']">{{ n.title }}<span v-if="!n.read_at" class="ml-2 inline-block h-1.5 w-1.5 rounded-full bg-brand align-middle"><span class="sr-only">{{ t('unread', 'sin leer') }}</span></span></span>
                <span v-if="n.detail" class="mt-0.5 block break-words text-ink-muted" :class="metaSize">{{ n.detail }}</span>
              </button>
              <span class="relative flex shrink-0 items-start self-start text-ink-muted" :class="metaSize">
                <span class="whitespace-nowrap tabular-nums group-focus-within/row:opacity-0 group-hover/row:opacity-0 touch:!opacity-100">{{ whenLabel(n.created_at, clock, t) }}</span>
                <span class="absolute -right-1.5 -top-1 bg-surface opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 touch:static touch:-my-2.5 touch:-mr-3 touch:bg-transparent touch:opacity-100">
                  <UiIconBtn icon="trash" class="text-ink-500" data-tip :title="t('Delete', 'Borrar')" :label="`${t('Delete', 'Borrar')}: ${n.title}`" data-cy="bell-notice-delete" @click="bell.removeNotices([n.id])" />
                </span>
              </span>
            </li>
          </ul>
        </template>
      </template>
    </div>

    <div v-if="undo" class="flex shrink-0 items-center justify-between gap-3 border-t border-line bg-surface-subtle px-5 py-2" :class="metaSize" role="status" data-cy="bell-undo">
      <span class="text-ink-900">
        <template v-if="undo.closed">{{ undo.tasks.length === 1 ? t('Task closed', 'Tarea cerrada') : t(`${undo.tasks.length} tasks closed`, `${undo.tasks.length} tareas cerradas`) }}</template>
        <template v-else>{{ undo.tasks.length === 1 ? t('Task deleted', 'Tarea borrada') : t(`${undo.tasks.length} tasks deleted`, `${undo.tasks.length} tareas borradas`) }}</template>
      </span>
      <button type="button" :class="small" data-cy="bell-undo-button" @click="bell.undoRemove()">{{ t('Undo', 'Deshacer') }}</button>
    </div>

    <div class="flex shrink-0 items-center gap-1 border-t border-line px-3 py-2">
      <template v-if="tab === 'todo' && selecting">
        <button type="button" :class="small" data-cy="bell-select-all" @click="pickAll">{{ t(`All (${pickedIds.length} of ${pickable.length})`, `Todas (${pickedIds.length} de ${pickable.length})`) }}</button>
        <span class="flex-1" />
        <button type="button" :class="small" :disabled="!pickedIds.length" data-cy="bell-select-done" @click="forPicked('done')">{{ t('Done', 'Hechas') }}</button>
        <button type="button" :class="small" :disabled="!pickedIds.length" data-cy="bell-select-delete" @click="forPicked('remove')">{{ t('Delete', 'Borrar') }}</button>
        <button type="button" :class="small" data-cy="bell-select-cancel" @click="stopSelecting">{{ t('Cancel', 'Cancelar') }}</button>
      </template>
      <template v-else-if="tab === 'todo'">
        <button type="button" :class="[small, 'flex items-center gap-2']" data-cy="bell-new-task" @click="emit('create')">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          {{ t('New task', 'Nueva tarea') }}
        </button>
        <span class="flex-1" />
        <button v-if="pickable.length" type="button" :class="small" data-cy="bell-select" @click="selecting = true">{{ t('Select', 'Seleccionar') }}</button>
      </template>
      <template v-else>
        <button type="button" :class="small" :disabled="!counts.unread" data-cy="bell-read-all" @click="bell.readAllNotices()">{{ t('Mark all as read', 'Marcar todo como leído') }}</button>
        <span class="flex-1" />
        <button type="button" :class="small" :disabled="!noticeRows.some((n) => n.read_at)" data-cy="bell-delete-read" @click="bell.removeNotices('read')">{{ t('Delete the read ones', 'Borrar los leídos') }}</button>
      </template>
    </div>
  </div>
</template>
