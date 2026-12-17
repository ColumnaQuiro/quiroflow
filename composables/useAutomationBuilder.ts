import type { TemplateSendValues } from '~/utils/whatsappTemplateDraft'
import { starterEmailDesign } from '~/utils/emailDesign'
import type { DocField } from '~/utils/docFields'
import type { InjectionKey } from 'vue'
import { OUTLETS } from '~/utils/automationCatalog'
import { chainOf, findProblems, newStepId, normalizePositions, subtreeIds, withAtom, type DraftRule, type DraftStep, type Problem } from '~/utils/automationTree'
import { defaultFiltersFor, isGroupAtom, isLeadAtom, momentDef, ruleAtom, type TriggerAtom } from '~/utils/automationTrigger'
import { emptyLookup, type NameLookup } from '~/utils/automationDescribe'
import type { InsertPoint } from '~/utils/automationLayout'
import { serverMessage } from '~/utils/serverMessage'
import { answerKey, leadAnswersFromEvents } from '~/utils/automationFields'
import { automationTreeVersion } from '~/utils/automationVersion'
import { asPatientIds } from '~/utils/automationAudience'
import type { BroadcastRecipients } from '~/composables/useBroadcastRecipients'

// The state of the automation builder: the rule and its tree as they are on
// screen, what they were when loaded (so "unsaved changes" means something),
// an undo history, and the one save that writes it all (auto-saved by
// pages/automations/[id].vue through useAutoSave).
//
// Created once by pages/automations/[id].vue and handed to every panel with
// provide/inject, so the canvas, the inspector and the settings tab edit the
// same draft.

export interface RuleStepStats {
  here: number
  failedHere: number
  applied: number
  yes: number
  no: number
  met: number
  timedOut: number
  failed: number
  whatsapp: { sent: number; delivered: number; read: number; failed: number; recorded: number }
  email: { sent: number; delivered: number; opened: number; clicked: number; bounced: number; failed: number; recorded: number }
}
export interface RuleTotals {
  inside: number
  failedRuns: number
  entered: number
  converted: number
  booked: number
  whatsapp: RuleStepStats['whatsapp']
  email: RuleStepStats['email']
}

export interface WhatsAppTemplate {
  /** Meta's id, which an edit is addressed to. */
  id: string | null
  name: string
  language: string
  category: string
  status: string
  bodyText: string
  bodyExamples?: string[]
  footerText?: string | null
  headerText: string | null
  variableCount: number
  urlButtonCount: number
  mediaHeaderFormat: string | null
  headerExample?: string | null
  buttons?: { type: string; text: string; dynamic: boolean; url?: string | null; phoneNumber?: string | null; example?: string | null }[]
  /** The file uploaded with the template when it was created in QuiroFlow: attached by default. */
  headerMedia?: { type: string; storage_path: string; filename: string }
  /** The form its form button opens, when it was created with one in QuiroFlow: chosen by default. */
  form?: { docTemplateId: string }
  /** What QuiroFlow fills it with on each send, when it was created here: the place, a link's end, a code. */
  sendValues?: TemplateSendValues | null
}

interface Draft {
  rule: DraftRule
  enabled: boolean
  steps: DraftStep[]
}

export type Selection = { kind: 'trigger' } | { kind: 'step'; id: string } | { kind: 'insert'; point: InsertPoint } | null

const blankRule = (): DraftRule => ({
  name: '',
  trigger: { subject: 'appointment', moment: 'completed', timing: null, options: {} },
  filters: {},
  is_marketing: false,
  dry_run: false,
  entry_mode: 'every_time',
  exit_on: [],
  quiet_hours: null,
  segment: null,
})

export function defaultConfig(type: string): Record<string, any> {
  switch (type) {
    case 'whatsapp_template':
      return { template_name: '', template_language: 'es', variables: [], doc_template_ids: [], match_patient_language: true }
    case 'email':
      // New emails are built from blocks; `body` stays for the plain editor's emails.
      return { subject: '', body: '', design: starterEmailDesign('es') }
    case 'webhook':
      return { url: '', secret: null }
    case 'delay':
      return { delay_minutes: 1440 }
    case 'wait_until':
      return { event: 'appointment.booked', timeout_minutes: 7 * 1440 }
    case 'branch':
      return { title: '', match: 'all', conditions: [] }
    case 'tag':
      return { mode: 'add', tag: '' }
    case 'patient_type':
      return { mode: 'add', type_id: null }
    case 'assign_exercises':
      return { kind: 'program', program_id: null, schedule_id: null }
    case 'notify':
      return { to: {}, title: '' }
    case 'lead_stage':
      return { stage: 'contacted' }
    case 'lead_assign':
      return { team_member_id: null }
    default:
      return {}
  }
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/**
 * A new one-off send (an "envío"): a group checked once, aimed at whoever the
 * clinic chooses, with one email ready to write. Marketing by default -- a
 * newsletter or an offer is, and a send that is not can say so -- so it only
 * reaches patients who accepted it until someone decides otherwise.
 *
 * `to` aims it from the start: patients chosen on the Patients page, or the
 * list or segment that page was showing.
 */
export function newBroadcastDraft(name: string, to?: BroadcastRecipients | null): { rule: DraftRule; steps: DraftStep[] } {
  const audience = to && 'audience' in to ? to.audience : null
  const patientIds = to && 'patientIds' in to ? asPatientIds(to.patientIds) : []
  return {
    rule: { ...blankRule(), name, trigger: { subject: 'group', moment: 'scheduled', timing: null, options: {} }, is_marketing: true, entry_mode: 'once_ever', segment: { filters: {}, audience, exclude: [], patient_ids: patientIds, schedule: { kind: 'once' }, reentry_days: null } },
    steps: [{ id: crypto.randomUUID(), action_type: 'email', position: 0, parent_id: null, branch: null, config: defaultConfig('email') }],
  }
}

/** Whether a rule is a one-off send: a group, checked once. */
export const isBroadcastRule = (rule: { trigger?: unknown; trigger_event?: string | null; segment?: { schedule?: { kind?: string } | null } | null }) =>
  isGroupAtom(ruleAtom(rule)) && rule.segment?.schedule?.kind === 'once'
/** The "only if" filters about the appointment the moment brought: meaningless without one. */
const APPOINTMENT_FILTER_KEYS = ['appointment_type_id', 'appointment_type_ids', 'practitioner_ids', 'no_prior_appointments', 'appointment_statuses', 'appointment_sources', 'appointment_clinic_ids', 'reminder_unanswered', 'appointment_confirmed', 'visit_number']

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function useAutomationBuilder() {
  const t = useT()
  const supabase = useSupabaseClient()
  const store = useAccountStore()

  const ruleId = ref<string | null>(null)
  const draft = ref<Draft>({ rule: blankRule(), enabled: false, steps: [] })
  const original = ref('')
  const loaded = ref(false)
  const missing = ref(false)
  const loadError = ref('')
  const saving = ref(false)
  const savedAt = ref<number | null>(null)
  const createdAt = ref<string | null>(null)
  // What is stored, as of the last load or save (utils/automationVersion.ts):
  // sent with every save so one made elsewhere in between is not overwritten.
  const version = ref<string | null>(null)
  // When a group send went out (segment_last_run_at): a one-off send with it
  // set never goes again, whatever its date now says.
  const lastRunAt = ref<string | null>(null)

  const stats = ref<{ rule: RuleTotals | null; steps: Record<string, RuleStepStats> }>({ rule: null, steps: {} })
  const canReadWhatsApp = ref(true)
  const hasGrowth = ref(true)
  const delayNowWaits = ref(false)

  const lookup = ref<NameLookup>(emptyLookup())
  const templates = ref<WhatsAppTemplate[]>([])
  // Meta has them but has not approved them: just created, back in review
  // after an edit, rejected or paused. Not offered to pick, but a step that
  // already sends one is told it is waiting, not that it does not exist.
  const templatesInReview = ref<WhatsAppTemplate[]>([])
  const templatesError = ref('')
  // With their blocks: a branch can ask about an answer, and offers the
  // questions of the form it is about.
  const docTemplates = ref<{ id: string; title: string; fields: DocField[] }[]>([])
  // The questions leads have answered on their forms, newest wording first --
  // each one a variable a lead automation can fill ({{answer_…}}).
  const leadQuestions = ref<{ key: string; question: string }[]>([])

  const selection = ref<Selection>({ kind: 'trigger' })

  const snapshot = () => JSON.stringify(draft.value)
  const dirty = computed(() => loaded.value && snapshot() !== original.value)
  const isLead = computed(() => isLeadAtom(draft.value.rule.trigger))
  const stepsById = computed(() => new Map(draft.value.steps.map((s) => [s.id, s])))

  /** Steps added, removed or changed since the last save -- "you have changes in 2 steps". */
  const changedStepCount = computed(() => {
    if (!original.value) return 0
    const before = (JSON.parse(original.value) as Draft).steps
    const beforeById = new Map(before.map((s) => [s.id, JSON.stringify(s)]))
    let n = 0
    for (const s of draft.value.steps) if (beforeById.get(s.id) !== JSON.stringify(s)) n++
    for (const s of before) if (!stepsById.value.has(s.id)) n++
    return n
  })

  /** A step as it was when last saved -- for naming one the draft has removed. */
  function savedStep(id: string): DraftStep | null {
    if (!original.value) return null
    return ((JSON.parse(original.value) as Draft).steps.find((s) => s.id === id) ?? null)
  }

  const problems = computed<Problem[]>(() => findProblems(draft.value.rule, draft.value.steps, templatesError.value ? null : templates.value.length || templatesInReview.value.length ? ([...templates.value, ...templatesInReview.value] as never) : null))

  // ------------------------------------------------------------ undo
  const history = ref<string[]>([])
  let lastState = ''
  let historyTimer: ReturnType<typeof setTimeout> | undefined
  let restoring = false
  watch(
    draft,
    () => {
      if (!loaded.value || restoring) return
      clearTimeout(historyTimer)
      // Typing a subject is one step of undo, not one per letter.
      historyTimer = setTimeout(() => {
        const now = snapshot()
        if (lastState && now !== lastState) {
          history.value.push(lastState)
          if (history.value.length > 60) history.value.shift()
        }
        lastState = now
      }, 400)
    },
    { deep: true },
  )
  const canUndo = computed(() => history.value.length > 0)
  function undo() {
    clearTimeout(historyTimer)
    const current = snapshot()
    // A change still inside the debounce window is undone first.
    const previous = current !== lastState && lastState ? lastState : history.value.pop()
    if (!previous) return
    restoring = true
    draft.value = JSON.parse(previous)
    lastState = previous
    nextTick(() => (restoring = false))
    if (selection.value?.kind === 'step' && !stepsById.value.has(selection.value.id)) selection.value = { kind: 'trigger' }
  }

  function resetBaseline() {
    original.value = snapshot()
    lastState = original.value
    history.value = []
  }

  /**
   * The on/off switch, flipped on an automation already saved: what is saved,
   * not an edit. The baseline and the undo history take the same value, so it
   * neither shows "Unsaved changes" nor comes back with Undo -- and any edit
   * made meanwhile stays an edit.
   */
  function markEnabled(value: boolean) {
    const withIt = (state: string) => (state ? JSON.stringify({ ...JSON.parse(state), enabled: value }) : state)
    restoring = true
    draft.value.enabled = value
    original.value = withIt(original.value)
    lastState = withIt(lastState)
    history.value = history.value.map(withIt)
    nextTick(() => (restoring = false))
  }

  // ------------------------------------------------------------ loading
  async function loadLookups() {
    const [types, members, roles, memberships, docs, forms, patientTypes, programs, schedules] = await Promise.all([
      supabase.from('appointment_types').select('id, name, archived_at').order('name'),
      supabase.from('team_members').select('id, full_name, is_practitioner').is('deleted_at', null).order('full_name'),
      supabase.from('account_roles').select('id, name').order('name'),
      supabase.from('memberships').select('id, name').order('name'),
      // Originals only: an automation names the form, and each patient is
      // sent the version in their language (docTemplateForLanguage).
      supabase.from('doc_templates').select('id, title, fields').is('translation_of', null).order('title'),
      // Recent form submissions are enough to know which questions the
      // clinic's forms ask; there is no catalogue of them anywhere else.
      supabase.from('lead_events').select('body').eq('account_id', store.accountId ?? '').eq('kind', 'qualification').order('occurred_at', { ascending: false }).limit(300),
      // Patient types and exercises, for the type trigger, the type and
      // exercise steps, and the "patient type" condition.
      supabase.from('patient_types').select('id, name').is('archived_at', null).order('name'),
      supabase.from('exercise_programs').select('id, name').order('name'),
      supabase.from('exercise_schedules').select('id, name').order('name'),
    ])
    lookup.value = {
      ...lookup.value,
      appointmentTypes: ((types.data ?? []) as { id: string; name: string }[]),
      members: (members.data ?? []) as { id: string; full_name: string }[],
      practitioners: ((members.data ?? []) as { id: string; full_name: string; is_practitioner: boolean }[]).filter((m) => m.is_practitioner),
      roles: (roles.data ?? []) as { id: string; name: string }[],
      memberships: (memberships.data ?? []) as { id: string; name: string }[],
      clinics: store.clinics.map((c) => ({ id: c.id, name: c.name })),
      patientTypes: (patientTypes.data ?? []) as { id: string; name: string }[],
      exercisePrograms: (programs.data ?? []) as { id: string; name: string }[],
      exerciseSchedules: (schedules.data ?? []) as { id: string; name: string }[],
    }
    docTemplates.value = ((docs.data ?? []) as { id: string; title: string; fields: unknown }[]).map((d) => ({ ...d, fields: Array.isArray(d.fields) ? (d.fields as DocField[]) : [] }))
    lookup.value = { ...lookup.value, docTemplates: docTemplates.value }
    // Lists and segments, to name them in the "in a list or segment" filter.
    const [audienceLists, audienceSegments] = await Promise.all([
      supabase.from('patient_lists').select('id, name').order('name'),
      supabase.from('patient_segments').select('id, name').order('name'),
    ])
    lookup.value = {
      ...lookup.value,
      audiences: [
        ...((audienceLists.data ?? []) as { id: string; name: string }[]).map((l) => ({ kind: 'list' as const, id: l.id, name: l.name })),
        ...((audienceSegments.data ?? []) as { id: string; name: string }[]).map((s) => ({ kind: 'segment' as const, id: s.id, name: s.name })),
      ],
    }
    const questions = new Map<string, string>()
    for (const a of leadAnswersFromEvents((forms.data ?? []) as { body: unknown }[])) {
      const key = answerKey(a.question)
      if (key && !questions.has(key)) questions.set(key, a.question)
    }
    leadQuestions.value = [...questions].map(([key, question]) => ({ key, question }))
  }

  async function loadTemplates() {
    try {
      const res = await useStaffFetch<{ templates: WhatsAppTemplate[]; inReview?: WhatsAppTemplate[] }>('/api/whatsapp/templates')
      templates.value = res.templates
      templatesInReview.value = res.inReview ?? []
      templatesError.value = ''
      lookup.value = { ...lookup.value, templates: res.templates }
    } catch (e) {
      templatesError.value = serverMessage(e) ?? t('Could not load the WhatsApp templates.', 'No se han podido cargar las plantillas de WhatsApp.')
    }
  }

  /**
   * The rule and its steps, read straight from the database under the
   * caller's own RLS (any member reads automation_rules). That is one hop
   * from the browser; going through /api/automations/:id was a Netlify
   * function, then the caller's team member, then their permission, then
   * nine queries for the stats -- each hop a round trip from the function to
   * the database -- and the canvas waited on all of it, seconds to open.
   * Null when there is no such rule on this account.
   */
  async function readTree(id: string) {
    if (!UUID.test(id)) return null
    const accountId = store.accountId ?? ''
    const [rule, steps] = await Promise.all([
      supabase.from('automation_rules').select('name, trigger, trigger_event, enabled, filters, is_marketing, service_reason, dry_run, entry_mode, exit_on, quiet_hours, segment, segment_last_run_at, created_at').eq('id', id).eq('account_id', accountId).maybeSingle(),
      supabase.from('automation_actions').select('id, action_type, position, config, parent_id, branch').eq('rule_id', id).eq('account_id', accountId).order('position'),
    ])
    if (rule.error) throw rule.error
    if (steps.error) throw steps.error
    if (!rule.data) return null
    return { rule: rule.data as any, steps: (steps.data ?? []) as DraftStep[], version: automationTreeVersion(rule.data, steps.data ?? []) }
  }

  /**
   * What the canvas shows beside the steps -- each step's last 30 days, and
   * the flags only the server can answer. It arrives after the canvas does
   * and fills in under it, rather than holding the whole builder on a
   * skeleton. A failure leaves the figures as they were; nothing to edit
   * depends on them.
   */
  let extrasSeq = 0
  async function loadExtras(id: string) {
    const seq = ++extrasSeq
    try {
      const res = await useStaffFetch<{
        stats: { rule: RuleTotals; steps: Record<string, RuleStepStats> }
        canReadWhatsApp: boolean
        hasGrowth: boolean
        delayNowWaits: boolean
      }>(`/api/automations/${id}`)
      // Another automation opened, or a newer re-read went out, meanwhile.
      if (seq !== extrasSeq || ruleId.value !== id) return
      stats.value = res.stats
      canReadWhatsApp.value = res.canReadWhatsApp
      hasGrowth.value = res.hasGrowth
      delayNowWaits.value = res.delayNowWaits
    } catch {
      // Kept as they were: see above.
    }
  }

  /**
   * `silent` re-reads the rule already on screen -- after a save, a pause, a
   * change on the People tab -- without dropping `loaded`, which blanked the
   * canvas to a skeleton and redrew it every time.
   *
   * Resolves once the draft is on screen; the stats follow on their own.
   */
  async function load(id: string, opts: { silent?: boolean } = {}) {
    const silent = !!opts.silent && loaded.value && ruleId.value === id
    ruleId.value = id
    if (!silent) {
      loaded.value = false
      missing.value = false
      loadError.value = ''
      // Not the figures of the automation that was open before this one.
      stats.value = { rule: null, steps: {} }
      hasGrowth.value = store.hasGrowthAddon
      delayNowWaits.value = false
    }
    // Sent before the tree is read, so the two travel together.
    loadExtras(id)
    try {
      const tree = await readTree(id)
      if (ruleId.value !== id) return
      if (!tree) {
        if (silent) resetBaseline()
        else missing.value = true
        return
      }
      const { enabled, created_at, segment_last_run_at, ...stored } = tree.rule
      // Not part of the version (the engine sets it, not an edit): kept current
      // even by a re-read that leaves the draft alone.
      lastRunAt.value = segment_last_run_at ?? null
      // A re-read that finds what is already on screen leaves it alone (and
      // the undo history with it). One that finds unsaved edits on screen
      // leaves them too: they are this person's, and if the automation did
      // change elsewhere their next save says so (`conflict`) rather than
      // having a refresh quietly throw them away.
      if (silent && (dirty.value || (tree.version === version.value && enabled === draft.value.enabled))) return
      // The atom, and the "only if" filters without the old trigger settings.
      const rest = withAtom(stored as { trigger?: unknown; trigger_event?: string; filters?: Record<string, any> } & Record<string, any>)
      // Replacing the draft under a loaded canvas is not an edit to undo.
      if (silent) restoring = true
      draft.value = {
        rule: {
          name: rest.name ?? '',
          trigger: rest.trigger,
          filters: rest.filters,
          is_marketing: rest.is_marketing ?? false,
          service_reason: rest.service_reason ?? null,
          dry_run: rest.dry_run ?? false,
          entry_mode: rest.entry_mode ?? 'every_time',
          exit_on: rest.exit_on ?? [],
          quiet_hours: rest.quiet_hours ?? null,
          segment: rest.segment ?? null,
        },
        enabled,
        steps: normalizePositions(tree.steps.map((s) => ({ id: s.id, action_type: s.action_type, config: s.config ?? {}, parent_id: s.parent_id ?? null, branch: s.branch ?? null, position: s.position }))),
      }
      createdAt.value = created_at
      version.value = tree.version
      loaded.value = true
      resetBaseline()
      if (silent) nextTick(() => (restoring = false))
    } catch (e: any) {
      // Keep what is on screen, rather than swapping a working canvas for an
      // error over a failed re-read -- and keep its unsaved edits unsaved, so
      // auto-save still writes them.
      if (silent) {
        restoring = false
        return
      }
      if (ruleId.value !== id) return
      loadError.value = t('Could not load this automation.', 'No se ha podido cargar esta automatización.')
    }
  }

  function initNew(from?: { rule: DraftRule; steps: DraftStep[] }, opts: { unsaved?: boolean } = {}) {
    ruleId.value = null
    version.value = null
    lastRunAt.value = null
    // A template or an AI draft may name an old trigger: it gets its atom here.
    draft.value = from ? { rule: { ...(withAtom(clone(from.rule)) as DraftRule), trigger_event: undefined }, enabled: false, steps: normalizePositions(clone(from.steps)) } : { rule: { ...blankRule(), name: t('New automation', 'Nueva automatización') }, enabled: false, steps: [] }
    stats.value = { rule: null, steps: {} }
    hasGrowth.value = store.hasGrowthAddon
    loaded.value = true
    // Unsaved by definition (isNew), but not "changed" until something is --
    // except a draft someone asked the AI for, which leaving would throw away.
    resetBaseline()
    if (opts.unsaved) original.value = ''
  }
  const isNew = computed(() => !ruleId.value)

  // ------------------------------------------------------------ editing
  function updateRule(patch: Partial<DraftRule>) {
    draft.value.rule = { ...draft.value.rule, ...patch }
  }
  function updateStepConfig(id: string, patch: Record<string, any>) {
    const step = draft.value.steps.find((s) => s.id === id)
    if (step) step.config = { ...step.config, ...patch }
  }
  function replaceStepConfig(id: string, config: Record<string, any>) {
    const step = draft.value.steps.find((s) => s.id === id)
    if (step) step.config = config
  }

  /**
   * A new step at a "+". A condition or a wait put in the middle of a chain
   * takes what followed it into its first path (Yes / It happened): nothing
   * can follow a fork in its own chain.
   */
  function addStep(point: InsertPoint, type: string) {
    const id = newStepId()
    const steps = draft.value.steps
    const chain = chainOf(steps, point.parentId, point.branch)
    const outlets = OUTLETS[type]
    const moved = outlets ? chain.filter((s) => s.position >= point.index) : []
    for (const s of chain) if (s.position >= point.index && !moved.includes(s)) s.position += 1
    moved.forEach((s, i) => {
      s.parent_id = id
      s.branch = outlets![0]
      s.position = i
    })
    steps.push({ id, action_type: type, config: defaultConfig(type), parent_id: point.parentId, branch: point.branch, position: point.index })
    draft.value.steps = normalizePositions(steps)
    selection.value = { kind: 'step', id }
    return id
  }

  function removeStep(id: string) {
    const gone = subtreeIds(draft.value.steps, id)
    draft.value.steps = normalizePositions(draft.value.steps.filter((s) => !gone.has(s.id)))
    selection.value = { kind: 'trigger' }
  }

  function duplicateStep(id: string) {
    const step = stepsById.value.get(id)
    if (!step || OUTLETS[step.action_type]) return
    const copyId = newStepId()
    for (const s of chainOf(draft.value.steps, step.parent_id, step.branch)) if (s.position > step.position) s.position += 1
    draft.value.steps.push({ ...clone(step), id: copyId, position: step.position + 1 })
    draft.value.steps = normalizePositions(draft.value.steps)
    selection.value = { kind: 'step', id: copyId }
  }

  /**
   * A new trigger. The "only if" filters a moment cannot use go (an
   * appointment's type for a birthday), and the ones a timed appointment
   * moment starts with come (only booked visits before one starts). Steps
   * that only make sense in a lead rule go when the trigger stops being one.
   */
  function setTrigger(atom: TriggerAtom) {
    const wasLead = isLead.value
    const before = draft.value.rule.trigger
    const lead = isLeadAtom(atom)
    const momentChanged = before.subject !== atom.subject || before.moment !== atom.moment
    let filters = draft.value.rule.filters
    if (momentChanged) {
      const def = momentDef(atom.subject, atom.moment)
      const kept = { ...filters }
      if (!def?.appointmentContext) for (const k of APPOINTMENT_FILTER_KEYS) delete kept[k]
      delete kept.appointment_statuses
      filters = { ...kept, ...defaultFiltersFor(atom) }
    } else if (atom.subject === 'invoice' && !!atom.timing !== !!before.timing) {
      // An invoice counted from its date starts as a payment reminder.
      const { invoice_unpaid: _, ...kept } = filters
      filters = { ...kept, ...defaultFiltersFor(atom) }
    }
    updateRule({ trigger: atom, filters, ...(lead ? { entry_mode: 'once_ever' } : {}) })
    if (isGroupAtom(atom) && !draft.value.rule.segment) {
      updateRule({ segment: { filters: {}, schedule: { kind: 'weekly', weekday: 1, time: '10:00' }, reentry_days: null }, entry_mode: 'once_ever' })
    }
    if (!isGroupAtom(atom) && draft.value.rule.segment) updateRule({ segment: null })
    if (wasLead && !lead) {
      for (const s of draft.value.steps.filter((x) => x.action_type === 'lead_stage' || x.action_type === 'lead_assign')) removeStep(s.id)
      updateRule({ exit_on: draft.value.rule.exit_on.filter((e) => e !== 'lead.converted') })
    }
  }

  // ------------------------------------------------------------ saving
  type SaveOutcome =
    | { ok: true }
    | { ok: false; people: { stepId: string; actionType: string; count: number }[] }
    | { ok: false; problems: Problem[] }
    | { ok: false; conflict: true }
    | { ok: false; error: string; status: number | null }

  /**
   * Writes the draft as it is now. `enabled` only when switching on or off
   * on purpose: left out, the stored one stands, so a save can never flip it
   * (an auto-save from a tab that missed a pause would otherwise undo it).
   * `force` drops the version check: "keep mine" after a conflict.
   *
   * The draft is NOT re-read afterwards. It used to be, which was fine behind
   * a Save button and is not behind auto-save: whatever was typed while the
   * request was out would be replaced by the server's copy, and every save
   * would wipe the undo history. What was sent becomes the baseline instead,
   * so edits made meanwhile stay "unsaved" and go with the next save.
   */
  async function save(opts: { enabled?: boolean; removedPolicy?: 'move_on' | 'take_out'; force?: boolean } = {}): Promise<SaveOutcome> {
    saving.value = true
    const sent = clone(draft.value)
    if (opts.enabled !== undefined) sent.enabled = opts.enabled
    const body = {
      rule: sent.rule,
      steps: sent.steps,
      enabled: opts.enabled,
      removedPolicy: opts.removedPolicy,
      baseVersion: opts.force ? undefined : (version.value ?? undefined),
    }
    try {
      const wasNew = !ruleId.value
      const res = wasNew
        ? await useStaffFetch<{ id: string; version: string | null }>('/api/automations', { method: 'POST', body })
        : await useStaffFetch<{ id: string; version: string | null }>(`/api/automations/${ruleId.value}`, { method: 'PUT', body })
      if (wasNew) {
        ruleId.value = res.id
        createdAt.value = new Date().toISOString()
        // The flags only the server knows (Growth, old delays); a rule that
        // already existed has them from its load.
        loadExtras(res.id)
      }
      version.value = res.version ?? null
      if (opts.enabled !== undefined) draft.value.enabled = opts.enabled
      original.value = JSON.stringify(sent)
      savedAt.value = Date.now()
      return { ok: true }
    } catch (e: any) {
      const status = e?.statusCode ?? e?.response?.status ?? null
      const data = e?.data?.data
      if (status === 409 && data?.conflict) return { ok: false, conflict: true }
      if (status === 409 && data?.people) return { ok: false, people: data.people }
      if (status === 422 && data?.problems) return { ok: false, problems: data.problems }
      return { ok: false, error: serverMessage(e) ?? t('Could not save.', 'No se ha podido guardar.'), status }
    } finally {
      saving.value = false
    }
  }

  function discard() {
    if (!original.value) return
    restoring = true
    draft.value = JSON.parse(original.value)
    nextTick(() => (restoring = false))
    resetBaseline()
    if (selection.value?.kind === 'step' && !stepsById.value.has(selection.value.id)) selection.value = { kind: 'trigger' }
  }

  return {
    ruleId,
    isNew,
    draft,
    loaded,
    missing,
    loadError,
    saving,
    savedAt,
    createdAt,
    version,
    lastRunAt,
    stats,
    canReadWhatsApp,
    hasGrowth,
    delayNowWaits,
    lookup,
    templates,
    templatesInReview,
    templatesError,
    docTemplates,
    leadQuestions,
    selection,
    dirty,
    isLead,
    stepsById,
    changedStepCount,
    savedStep,
    problems,
    canUndo,
    undo,
    loadLookups,
    loadTemplates,
    load,
    initNew,
    updateRule,
    updateStepConfig,
    replaceStepConfig,
    addStep,
    removeStep,
    duplicateStep,
    setTrigger,
    save,
    discard,
    markEnabled,
  }
}

export type AutomationBuilder = ReturnType<typeof useAutomationBuilder>
export const BUILDER_KEY: InjectionKey<AutomationBuilder> = Symbol('automation-builder')

export function useBuilder(): AutomationBuilder {
  const builder = inject(BUILDER_KEY)
  if (!builder) throw new Error('useBuilder() outside the automation builder')
  return builder
}
