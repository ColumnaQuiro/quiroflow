import { claimTitle, groupOldTasks, groupTasks, isOldTask, noticeText, taskTitle, type BellAbsence, type BellClock, type BellCorrection, type BellNotice, type BellTask } from '../utils/bellTasks'

// The bell: tasks to do and notices, for the web's side panel and the app's
// screen (20261228104500_bell_tasks_and_notices.sql). One state for the whole
// app, so the number in the bar, the panel and whatever closes a task agree.
//
// The number is asked for every minute while the page is in front (my_bell,
// one small query); the lists only when the panel is open.
const TASK_COLUMNS =
  'id, title, due_at, done_at, created_at, snoozed_until, created_by, kind, conversation_key, patient_id, lead_id, role_id, rule_id, appointment_id, receptionist_handover, own_patient_claim, patients(first_name, last_name), leads(full_name), automation_rules(name)'
/** Ids travel in the address of the request: in batches. */
const BATCH = 100

let started = false
let run = 0
/** One for the app: the ⋯ menu and the list are separate callers. */
let undoTimer: ReturnType<typeof setTimeout> | undefined

export function useBell() {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const authedFetch = useAuthedFetch()
  const { showToast } = useToast()
  const { preference: lang } = useLang()
  const { active: team, ensureLoaded: loadTeam, all: everyone } = useTeamDirectory()
  const t = useT()

  const open = useState<boolean>('bell-open', () => false)
  const tab = useState<'todo' | 'notices'>('bell-tab', () => 'todo')
  const counts = useState<{ todo: number; unread: boolean }>('bell-counts', () => ({ todo: 0, unread: false }))
  const tasks = useState<BellTask[]>('bell-tasks', () => [])
  const absences = useState<BellAbsence[]>('bell-absences', () => [])
  const corrections = useState<BellCorrection[]>('bell-corrections', () => [])
  const recalls = useState<number>('bell-recalls', () => 0)
  const notices = useState<BellNotice[]>('bell-notices', () => [])
  const loaded = useState<boolean>('bell-loaded', () => false)
  const failed = useState<boolean>('bell-failed', () => false)
  const now = useState<number>('bell-now', () => Date.now())
  /** Just deleted, while "Deshacer" is on screen. */
  const undo = useState<{ tasks: BellTask[]; closed: boolean } | null>('bell-undo', () => null)

  const me = computed(() => store.teamMember?.id ?? '')
  const clock = computed<BellClock>(() => ({ locale: uiLocaleTag(lang.value), hour: clockHourOptions(), now: now.value }))

  async function refreshCounts() {
    const accountId = store.accountId
    if (!accountId || !me.value) return
    const mine = ++run
    const { data, error } = await supabase.rpc('my_bell', { p_account_id: accountId })
    // A failed read keeps the last number rather than claiming zero.
    if (mine !== run || error) return
    const c = data as { todo?: number; unread?: boolean } | null
    counts.value = { todo: c?.todo ?? 0, unread: c?.unread ?? false }
  }

  async function load() {
    const accountId = store.accountId
    if (!accountId || !me.value) return
    const forMember = me.value
    now.value = Date.now()
    const [taskRows, absenceRows, correctionRows, recallCount, noticeRows] = await Promise.all([
      supabase.from('staff_tasks').select(TASK_COLUMNS).eq('account_id', accountId).is('done_at', null).order('created_at', { ascending: false }).limit(500),
      store.isOwner
        ? supabase
            .from('staff_absences')
            .select('id, team_member_id, kind, starts_on, ends_on, half_day, requested_at, team_members!staff_absences_team_member_id_fkey(full_name)')
            .eq('account_id', accountId)
            .eq('status', 'pending')
            .order('starts_on')
        : Promise.resolve({ data: [], error: null }),
      // What an owner decides, and what one proposed to this person.
      supabase
        .from('time_corrections')
        .select('id, work_date, kind, at, reason, requested_at, proposed_by, person:team_members!time_corrections_team_member_id_fkey(full_name), proposer:team_members!time_corrections_proposed_by_fkey(full_name), replaced:time_entries!time_corrections_replaces_entry_id_fkey(at)')
        .eq('account_id', accountId)
        .eq('status', 'pending')
        .or(`and(proposed_by.not.is.null,team_member_id.eq.${me.value})${store.isOwner ? ',proposed_by.is.null' : ''}`)
        .order('requested_at'),
      supabase.rpc('my_assigned_recalls', { p_account_id: accountId }),
      supabase.from('staff_notices').select('id, kind, data, patient_id, appointment_id, read_at, created_at, patients(first_name, last_name)').eq('account_id', accountId).order('created_at', { ascending: false }).limit(100),
      loadTeam().catch(() => undefined),
    ])
    if (forMember !== me.value) return
    failed.value = !!(taskRows.error || absenceRows.error || correctionRows.error || noticeRows.error)
    // What was ticked while the panel is open stays, crossed out, so a tick
    // can be taken back; it goes the next time the panel opens.
    if (!taskRows.error) {
      const rows = (taskRows.data ?? []) as unknown as BellTask[]
      const have = new Set(rows.map((x) => x.id))
      tasks.value = [...rows, ...tasks.value.filter((x) => x.done_at && !have.has(x.id))].sort((a, b) => b.created_at.localeCompare(a.created_at))
    }
    if (!absenceRows.error) absences.value = (absenceRows.data ?? []) as unknown as BellAbsence[]
    if (!correctionRows.error) corrections.value = (correctionRows.data ?? []) as unknown as BellCorrection[]
    if (!recallCount.error) recalls.value = recallCount.data ?? 0
    if (!noticeRows.error) notices.value = (noticeRows.data ?? []) as unknown as BellNotice[]
    loaded.value = true
    recount()
  }

  // ---------------------------------------------------------------- the lists
  const memberName = (id: string) => everyone.value.find((m) => m.id === id)?.full_name ?? ''
  const titleOf = (task: BellTask) => taskTitle(task, t, memberName, me.value)
  const awake = computed(() => tasks.value.filter((x) => !x.snoozed_until || Date.parse(x.snoozed_until) <= now.value))
  // Patients a colleague says are their own: decided, like leave, never ticked
  // off, put off or left to grow old. As my_bell() counts them.
  const claims = computed(() => tasks.value.filter((x) => x.own_patient_claim && x.patient_id && !x.done_at).map((x) => ({ id: x.id, patientId: x.patient_id!, title: claimTitle(x, t), at: x.created_at })))
  const current = computed(() => awake.value.filter((x) => !x.own_patient_claim && !isOldTask(x, now.value)))
  const old = computed(() => awake.value.filter((x) => !x.own_patient_claim && isOldTask(x, now.value) && !x.done_at))
  const rows = computed(() => groupTasks(current.value, titleOf))
  const oldRows = computed(() => groupOldTasks(old.value, t))
  const noticeRows = computed(() => notices.value.map((n) => ({ ...n, ...noticeText(n, clock.value, t, (cents, currency) => formatMoney(cents, { currency: currency as 'EUR' | 'USD' })) })))
  const nothingToDo = computed(() => !rows.value.length && !absences.value.length && !corrections.value.length && !claims.value.length && !recalls.value && !old.value.length)

  /** The number, from the lists on screen: at once, without waiting for the next count. */
  function recount() {
    run++
    counts.value = {
      todo: current.value.filter((x) => !x.done_at).length + absences.value.length + corrections.value.length + claims.value.length + Math.min(recalls.value, 1),
      unread: notices.value.some((n) => !n.read_at),
    }
  }

  // ------------------------------------------------------------------ changes
  type TaskChange = { done_at?: string | null; snoozed_until?: string | null; deleted_at?: string | null }
  async function change(ids: string[], values: TaskChange): Promise<boolean> {
    for (let i = 0; i < ids.length; i += BATCH) {
      const batch = ids.slice(i, i + BATCH)
      const { data, error } = await supabase.from('staff_tasks').update(values).in('id', batch).select('id')
      if (error || (data?.length ?? 0) < batch.length) {
        showToast(t('That could not be saved. Try again.', 'No se ha podido guardar. Vuelve a intentarlo.'), 'error')
        await load()
        return false
      }
    }
    return true
  }
  async function setDone(ids: string[], done: boolean) {
    const at = done ? new Date().toISOString() : null
    const wanted = new Set(ids)
    tasks.value = tasks.value.map((x) => (wanted.has(x.id) ? { ...x, done_at: at } : x))
    recount()
    await change(ids, { done_at: at })
  }
  /** Off everybody's list who had it. done_at goes with it, so whatever reads open tasks leaves it out. */
  async function remove(ids: string[], closed = false) {
    const wanted = new Set(ids)
    const gone = tasks.value.filter((x) => wanted.has(x.id))
    tasks.value = tasks.value.filter((x) => !wanted.has(x.id))
    recount()
    const at = new Date().toISOString()
    if (!(await change(ids, { deleted_at: at, done_at: at }))) return
    undo.value = { tasks: gone, closed }
    clearTimeout(undoTimer)
    undoTimer = setTimeout(() => (undo.value = null), 8000)
  }
  async function undoRemove() {
    const back = undo.value?.tasks
    if (!back) return
    undo.value = null
    // One that was already ticked comes back ticked.
    const open = back.filter((x) => !x.done_at).map((x) => x.id)
    const done = back.filter((x) => x.done_at).map((x) => x.id)
    if (open.length) await change(open, { deleted_at: null, done_at: null })
    if (done.length) await change(done, { deleted_at: null })
    tasks.value = [...tasks.value, ...back].sort((a, b) => b.created_at.localeCompare(a.created_at))
    recount()
  }
  async function snooze(ids: string[], until: Date) {
    const at = until.toISOString()
    const wanted = new Set(ids)
    tasks.value = tasks.value.map((x) => (wanted.has(x.id) ? { ...x, snoozed_until: at } : x))
    recount()
    if (await change(ids, { snoozed_until: at })) {
      const when = until.toLocaleDateString(clock.value.locale, { weekday: 'long', day: 'numeric', month: 'long' })
      const today = new Date().toDateString() === until.toDateString()
      const time = until.toLocaleTimeString(clock.value.locale, { ...clock.value.hour, minute: '2-digit' })
      showToast(today ? t(`Put off until ${time}`, `Pospuesta hasta las ${time}`) : t(`Put off until ${when}`, `Pospuesta hasta el ${when}`))
    }
  }
  /** `to` is "member:<id>" or "role:<id>", as the pickers write it. */
  async function reassign(ids: string[], to: string): Promise<boolean> {
    const [type, id] = to.split(':') as [string, string]
    for (const taskId of ids) {
      const { error } = await supabase.rpc('reassign_staff_task', { p_task_id: taskId, ...(type === 'role' ? { p_role_id: id } : { p_team_member_id: id }) })
      if (error) {
        showToast(t('The task could not be passed on.', 'No se ha podido pasar la tarea.'), 'error')
        await load()
        return false
      }
    }
    showToast(t('Passed on', 'Pasada'))
    await load()
    return true
  }
  async function create(task: { title: string; to: string; patientId: string | null; due: Date | null }): Promise<boolean> {
    const accountId = store.accountId
    if (!accountId) return false
    const [type, id] = task.to.split(':') as [string, string]
    // No select back: a task for somebody else is not the caller's to read.
    const { error } = await supabase.from('staff_tasks').insert({
      account_id: accountId,
      title: task.title.trim(),
      team_member_id: type === 'role' ? null : id,
      role_id: type === 'role' ? id : null,
      patient_id: task.patientId,
      due_at: task.due?.toISOString() ?? null,
    })
    if (error) {
      showToast(t("Couldn't add the task.", 'No se ha podido añadir la tarea.'), 'error')
      return false
    }
    showToast(t('Task created', 'Tarea creada'))
    await load()
    return true
  }
  /** Answers how many visits they still have booked those days, or null when it failed. */
  async function decideAbsence(id: string, approve: boolean): Promise<number | null> {
    try {
      const r = await authedFetch<{ visits: number }>(`/api/staff-absences/${id}/decide`, { method: 'POST', body: { approve } })
      absences.value = absences.value.filter((a) => a.id !== id)
      recount()
      return r.visits
    } catch {
      showToast(t("Couldn't decide it.", 'No se ha podido decidir.'), 'error')
      await load()
      return null
    }
  }

  /** From the bell or from Registro de jornada: the number goes down either way. */
  async function decideCorrection(id: string, approve: boolean): Promise<boolean> {
    try {
      await authedFetch(`/api/time-corrections/${id}/decide`, { method: 'POST', body: { approve } })
      const listed = corrections.value.some((c) => c.id === id)
      corrections.value = corrections.value.filter((c) => c.id !== id)
      if (listed) recount()
      else await refreshCounts()
      return true
    } catch {
      showToast(t("Couldn't decide it.", 'No se ha podido decidir.'), 'error')
      await load()
      return false
    }
  }

  /** Decided (OwnClaimActions wrote it): every request about that patient is answered. */
  function claimDecided(patientId: string) {
    tasks.value = tasks.value.filter((x) => !(x.own_patient_claim && x.patient_id === patientId))
    recount()
  }

  async function readNotices(ids: string[]) {
    const wanted = new Set(ids)
    const at = new Date().toISOString()
    notices.value = notices.value.map((n) => (wanted.has(n.id) && !n.read_at ? { ...n, read_at: at } : n))
    recount()
    const { error } = await supabase.from('staff_notices').update({ read_at: at }).in('id', ids).is('read_at', null)
    if (error) await load()
  }
  /** Every one, those past the hundred on screen too, or the dot would stay. */
  async function readAllNotices() {
    const at = new Date().toISOString()
    notices.value = notices.value.map((n) => (n.read_at ? n : { ...n, read_at: at }))
    recount()
    const { error } = await supabase.from('staff_notices').update({ read_at: at }).eq('team_member_id', me.value).is('read_at', null)
    if (error) await load()
  }
  async function removeNotices(which: string[] | 'read') {
    const gone = which === 'read' ? (n: BellNotice) => !!n.read_at : (n: BellNotice) => which.includes(n.id)
    notices.value = notices.value.filter((n) => !gone(n))
    recount()
    const q = supabase.from('staff_notices').delete()
    const { error } = which === 'read' ? await q.eq('team_member_id', me.value).not('read_at', 'is', null) : await q.in('id', which)
    if (error) await load()
  }

  // ------------------------------------------------------------------- opening
  async function show(which?: 'todo' | 'notices') {
    // Nothing to do and something to read: open on what there is.
    tab.value = which ?? (counts.value.todo === 0 && counts.value.unread ? 'notices' : 'todo')
    tasks.value = tasks.value.filter((x) => !x.done_at)
    open.value = true
    await load()
  }
  const hide = () => (open.value = false)

  function forget() {
    run++
    counts.value = { todo: 0, unread: false }
    tasks.value = []
    absences.value = []
    corrections.value = []
    recalls.value = 0
    notices.value = []
    undo.value = null
    loaded.value = false
    open.value = false
  }
  const refresh = () => (open.value ? load() : refreshCounts())

  /** Called by the staff layout; the timers are made once for the whole app. */
  function start() {
    watch(me, (id, before) => {
      if (before && before !== id) forget()
      if (id) refresh()
    }, { immediate: true })
    if (started) return
    started = true
    setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, 60_000)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refresh()
    })
    // Answering a chat or moving a visit on another screen closes its task.
    useRouter().afterEach(() => void refresh())
  }

  return {
    open, tab, counts, loaded, failed, clock, me, team, memberName, titleOf,
    rows, old, oldRows, absences, corrections, claims, recalls, noticeRows, nothingToDo, current, undo,
    start, show, hide, load, refresh,
    setDone, remove, undoRemove, snooze, reassign, create, decideAbsence, decideCorrection, claimDecided, readNotices, readAllNotices, removeNotices,
  }
}
