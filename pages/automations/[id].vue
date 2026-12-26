<script setup lang="ts">
import { BUILDER_KEY, isBroadcastRule, newBroadcastDraft, useAutomationBuilder } from '~/composables/useAutomationBuilder'
import { oneOffSendLabel, oneOffSendStatus } from '~/utils/oneOffSendStatus'
import { SEGMENT_PREVIEW_KEY, useSegmentPreview } from '~/composables/useSegmentPreview'
import { OUTLETS } from '~/utils/automationCatalog'
import { outletLabel, stepTitle } from '~/utils/automationDescribe'
import { chainOf, type Problem } from '~/utils/automationTree'
import { defaultAtom } from '~/utils/automationTrigger'
import type { AutoSaveOutcome } from '~/composables/useAutoSave'
import { serverMessage } from '~/utils/serverMessage'

// One automation: the canvas (Flow), who is in it (People), what it did
// (History) and its settings. One draft for all four, saved as it is edited.
//
// /automations/new is the same page with nothing saved yet.

useHead({ title: 'Automation' })
// One instance for every id: the first save of a new automation moves the URL
// from /new to its id, and a remount there would throw away the draft that
// was just saved and render the header against an empty one until it reloads.
// Moving between two automations is handled by the idParam watch below.
definePageMeta({ key: 'automation-builder' })

const t = useT()
const route = useRoute()
const router = useRouter()
const { showToast } = useToast()

const b = useAutomationBuilder()
provide(BUILDER_KEY, b)
// How many patients a group reaches today, one count for the whole page.
const audience = useSegmentPreview(b)
provide(SEGMENT_PREVIEW_KEY, audience)

const idParam = computed(() => String(route.params.id))
const wide = useMediaQuery('(min-width: 1200px)')
const phone = useMediaQuery('(max-width: 639px)')

type Tab = 'flow' | 'people' | 'history' | 'settings'
const tab = computed<Tab>(() => (['people', 'history', 'settings'].includes(String(route.query.tab)) ? (route.query.tab as Tab) : 'flow'))
function setTab(next: Tab) {
  router.replace({ query: { ...route.query, tab: next === 'flow' ? undefined : next, run: undefined } })
}

// "Create with AI" (AutomationsAiDraftDialog) hands its draft over in this
// state and opens /automations/new?from=ai: unsaved, switched off, and
// taken once, so a reload is a blank automation rather than the draft again.
const aiDraft = useAiAutomationDraft()
const fromAi = ref(false)
const broadcastRecipients = useBroadcastRecipients()

async function init() {
  // The automation first: it is what the canvas waits on, so its requests go
  // out ahead of the lookups and the WhatsApp templates (which reach Meta).
  // /automations/new?kind=broadcast: a one-off send, from the Sends tab.
  const pending = idParam.value === 'new' && route.query.from === 'ai' ? aiDraft.value : null
  aiDraft.value = null
  fromAi.value = !!pending
  // "Send a message" on the Patients page: the people it had selected, taken once.
  const recipients = idParam.value === 'new' && route.query.from === 'patients' ? broadcastRecipients.value : null
  broadcastRecipients.value = null
  const loading = idParam.value === 'new'
    ? b.initNew(pending ?? (route.query.kind === 'broadcast' ? newBroadcastDraft(t('New send', 'Nuevo envío'), recipients) : undefined), { unsaved: !!pending || !!recipients })
    : b.load(idParam.value)
  b.loadLookups()
  b.loadTemplates()
  await loading
  // From «Nueva automatización» (AutomationsNewDialog): its name, and a
  // segment instead of an event when asked. Then the trigger's panel, open,
  // is where the rest is chosen.
  if (idParam.value === 'new' && !pending) {
    if (!recipients && typeof route.query.name === 'string' && route.query.name.trim()) b.updateRule({ name: route.query.name.trim() })
    if (!recipients && route.query.start === 'segment' && b.draft.value.rule.trigger.subject !== 'group') {
      b.setTrigger(defaultAtom('group', 'scheduled'))
      const segment = b.draft.value.rule.segment ?? { filters: {} }
      b.updateRule({ segment: { ...segment, schedule: { kind: 'daily', time: '10:00' } } })
    }
    b.selection.value = { kind: 'trigger' }
  }
  if (typeof route.query.step === 'string' && b.stepsById.value.has(route.query.step)) b.selection.value = { kind: 'step', id: route.query.step }
}
onMounted(async () => {
  await init()
  // On a tablet the panel is a drawer over the canvas: start with it closed.
  // A new one keeps its trigger open: choosing it is the next thing to do.
  if (!wide.value && !route.query.step && idParam.value !== 'new') b.selection.value = null
})
// Saving a new automation moves the URL to its id; that is the same draft.
watch(idParam, (id) => {
  if (id === 'new') {
    if (b.ruleId.value) {
      b.initNew()
      b.selection.value = { kind: 'trigger' }
    }
  } else if (id !== b.ruleId.value) {
    b.load(id)
  }
})

// ---- saving
// The list keeps its last load to show on the way back (pages/automations/
// index.vue); anything written here makes that copy wrong, so it goes.
const forgetList = () => clearNuxtState('automations-list')

const people = ref<{ stepId: string; actionType: string; count: number }[] | null>(null)
const problems = ref<Problem[] | null>(null)
let pending: { enabled?: boolean } = {}
const removedTitles = ref<Record<string, string>>({})

// Auto-save. Every change is written on its own: a moment after the typing
// stops, at once when a field loses focus, on Cmd+S, and before leaving the
// page. The rules that keep that safe:
//
// - An automation that is ON only ever saves a COMPLETE state. While the
//   check that refuses switching it on finds something missing -- a step just
//   added and not filled in, a template not chosen yet -- nothing is written
//   and the status says why, so patients keep getting the last complete
//   version rather than half an edit. (The server refuses the same thing with
//   422 whatever the browser thinks.) It also waits longer for typing to stop
//   than a paused one does, so a pause mid-sentence is not what goes out.
// - A save never switches it on or off. Only the switch does that.
// - A save is refused when the automation was saved elsewhere since this
//   page loaded it (another tab, another person): nothing more is written
//   until the person chooses which version to keep.
// - Nobody's place is decided by a timer: removing a step that people are on
//   stops and asks, as the Save button did.
//
// A new automation is created, paused, by its first change: opening "New"
// and leaving untouched creates nothing.
const LIVE_DELAY_MS = 4000
const PAUSED_DELAY_MS = 1500
const live = computed(() => !b.isNew.value && b.draft.value.enabled)
// What a held save is waiting on, for the status's "Review" button.
const held = ref<{ kind: 'problems'; problems: Problem[] } | { kind: 'people'; people: NonNullable<typeof people.value> } | null>(null)
// The people dialog an auto-save opened and the person closed: not opened
// again by the next keystroke, only from "Review".
let dismissedPeople = ''

const missingMessage = () => t('Not saved: something is missing, and this automation is on', 'Sin guardar: falta algo y la automatización está activa')

async function persist(opts: { enabled?: boolean; removedPolicy?: 'move_on' | 'take_out'; force?: boolean; auto?: boolean } = {}): Promise<AutoSaveOutcome> {
  const wasNew = b.isNew.value
  const { auto, ...saveOpts } = opts
  const result = await b.save(saveOpts)
  if (result.ok) {
    forgetList()
    people.value = null
    problems.value = null
    held.value = null
    if (!auto) showToast(t('Saved', 'Guardado'))
    // Not while leaving: the move to its id would cancel the way out.
    if (wasNew && b.ruleId.value && !leaving) router.replace({ path: `/automations/${b.ruleId.value}`, query: { ...route.query, start: undefined, name: undefined } })
    return { ok: true }
  }
  if ('conflict' in result) {
    return { ok: false, state: 'conflict', message: t('Not saved: this automation was changed in another tab or by someone else', 'Sin guardar: esta automatización se ha cambiado en otra pestaña o por otra persona') }
  }
  if ('people' in result) {
    pending = { enabled: opts.enabled }
    removedTitles.value = Object.fromEntries(result.people.map((p) => [p.stepId, originalTitle(p.stepId) ?? '']))
    held.value = { kind: 'people', people: result.people }
    if (!auto || JSON.stringify(result.people) !== dismissedPeople) people.value = result.people
    return { ok: false, state: 'held', message: t('Not saved: choose what happens to the people on the step you removed', 'Sin guardar: elige qué pasa con las personas del paso que has quitado') }
  }
  if ('problems' in result) {
    pending = { enabled: opts.enabled }
    held.value = { kind: 'problems', problems: result.problems }
    // Asked for (switching on): show what is missing. Typed: the status says
    // so, and Review opens it -- not a dialog in the middle of a sentence.
    if (!auto) problems.value = result.problems
    // Switching on a PAUSED automation was refused, and its edits with it.
    // Paused, they can be saved as they are: written right after this.
    if (!auto && !live.value) {
      autosave.flush()
      return { ok: false, state: 'held', message: '' }
    }
    return { ok: false, state: 'held', message: missingMessage() }
  }
  if (!auto) showToast(result.error, 'error')
  // A dropped connection or a server error is worth trying again; a refusal
  // (no permission, a step that is not this automation's) would be refused again.
  const retry = result.status === null || result.status >= 500 || result.status === 408 || result.status === 429
  return { ok: false, state: 'error', message: result.error, retry }
}

const autosave = useAutoSave({
  source: () => b.draft.value,
  ready: () => b.loaded.value && !b.missing.value && !b.loadError.value,
  dirty: () => b.dirty.value,
  // Held here: only what is missing whatever the templates say (an empty
  // tag, a step with nothing chosen). A template that is not on the list the
  // browser read is left to the server, which checks it against what it can
  // read itself and refuses with 422 (held the same way) -- the list here may
  // be stale, or not loaded, and the old Save never held on it either.
  hold: () => {
    if (!live.value) return null
    const missing = findProblems(b.draft.value.rule, b.draft.value.steps, null)
    if (missing.length === 0) return null
    held.value = { kind: 'problems', problems: missing }
    return missingMessage()
  },
  save: () => persist({ auto: true }),
  delay: () => (live.value ? LIVE_DELAY_MS : PAUSED_DELAY_MS),
})

// A save somebody asked for is on its way. This, and not `b.saving`, is what
// disables the buttons that ask for one: pressing a button takes the focus off
// whatever had it, that starts an auto-save, and a button disabled by it
// between the press and the release never gets its click. There is nothing to
// protect either, since saveWith queues behind an auto-save.
const acting = ref(false)
/** A save made on purpose (switching on, pausing, choosing for removed steps), queued behind any auto-save. */
async function saveWith(opts: { enabled?: boolean; removedPolicy?: 'move_on' | 'take_out'; force?: boolean } = {}) {
  acting.value = true
  try {
    return (await autosave.run(() => persist(opts))).ok
  } finally {
    acting.value = false
  }
}
function reviewHeld() {
  if (held.value?.kind === 'people') people.value = held.value.people
  else if (held.value?.kind === 'problems') problems.value = held.value.problems
}
function dismissPeople() {
  dismissedPeople = JSON.stringify(people.value)
  people.value = null
}
// After a conflict: take what is stored now (this tab's edits go), or write
// this tab's over it.
async function loadLatest() {
  if (!b.ruleId.value) return
  await b.load(b.ruleId.value)
  autosave.resolve()
}
async function keepMine() {
  if (await saveWith({ force: true })) autosave.resolve()
}
// Esc closes the step's panel, as its × does -- unless something on top of
// it (a dialog, a menu, a picker) took the key first.
function onEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || !b.selection.value) return
  // The step menu inside the panel is the panel's own content, not on top of it.
  const above = [...document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="menu"], [role="listbox"]')]
    .some((el) => !el.closest('[data-test="inspector"]'))
  if (above) return
  b.selection.value = null
}
onMounted(() => document.addEventListener('keydown', onEscape))
onBeforeUnmount(() => document.removeEventListener('keydown', onEscape))
function onFocusOut() {
  // Nor while a question about this very save is open: it would only be
  // refused again, and forget what the person had asked for (`pending`).
  if (people.value || problems.value) return
  if (b.dirty.value) autosave.flush()
}
// Back on this tab with nothing unsaved: pick up what another tab or person
// saved meanwhile, before the next edit here would conflict with it. Leaving
// it: write what is pending, in case the tab is closed next.
function onVisibility() {
  if (document.visibilityState === 'hidden') {
    if (b.dirty.value) autosave.flush()
  } else if (b.ruleId.value && !b.dirty.value && autosave.state.value === 'saved') {
    b.load(b.ruleId.value, { silent: true })
  }
}
/** Under a missing thing: which step it is, as the canvas names it. */
function stepWhere(stepId: string) {
  const step = b.stepsById.value.get(stepId)
  return step ? stepTitle(t, step, b.lookup.value) : ''
}
function originalTitle(stepId: string) {
  const saved = b.savedStep(stepId)
  return saved ? stepTitle(t, saved, b.lookup.value) : null
}
function confirmRemoved(policy: 'move_on' | 'take_out') {
  saveWith({ ...pending, removedPolicy: policy })
}
function saveAsDraft() {
  problems.value = null
  saveWith({ enabled: false })
}
function gotoStep(stepId: string | null) {
  problems.value = null
  setTab('flow')
  b.selection.value = stepId ? { kind: 'step', id: stepId } : { kind: 'trigger' }
}

// ---- switching on and off
// Switching on says first what will happen -- a group (segment) counts who
// matches, anything else says what starts it. Pausing just happens. On a
// saved automation with nothing unsaved the switch moves at once and moves
// back if the server refuses; otherwise switching is saving the draft.
const segmentDialog = ref(false)
const activateDialog = ref(false)
const toggling = ref(false)
const noGrowth = computed(() => b.isLead.value && !b.hasGrowth.value)
/** Why it cannot be switched on, in words; '' when it can, or is on. */
const switchReason = computed(() => {
  if (noGrowth.value) return t('Lead automations need Growth', 'Las automatizaciones de leads necesitan Growth')
  if (b.draft.value.enabled) return ''
  const first = b.problems.value[0]
  if (!first) return ''
  const more = b.problems.value.length - 1
  return t(first.message[0], first.message[1]) + (more > 0 ? t(` (and ${more} more)`, ` (y ${more} más)`) : '')
})
function toggleEnabled() {
  if (b.draft.value.enabled) return setEnabled(false)
  if (switchReason.value) {
    problems.value = b.problems.value.length ? b.problems.value : null
    return
  }
  if (b.draft.value.rule.trigger.subject === 'group') segmentDialog.value = true
  else activateDialog.value = true
}
/** True once the server has it as asked. `quiet`: no toast, someone else says what happened. */
async function setEnabled(target: boolean, opts: { quiet?: boolean } = {}): Promise<boolean> {
  if (b.isNew.value || b.dirty.value) return saveWith({ enabled: target })
  const id = b.ruleId.value!
  const before = b.draft.value.enabled
  b.markEnabled(target)
  toggling.value = true
  try {
    await useStaffFetch(`/api/automations/${id}/enabled`, { method: 'POST', body: { enabled: target } })
    forgetList()
    if (!opts.quiet) showToast(target ? t('Switched on', 'Activada') : t('Paused', 'Pausada'))
    // Re-read for what the server set beside it; not over edits made meanwhile.
    if (b.ruleId.value === id && !b.dirty.value) await b.load(id, { silent: true })
    return true
  } catch (e: any) {
    if (b.ruleId.value === id) b.markEnabled(before)
    if (e?.data?.data?.problems) problems.value = e.data.data.problems
    else showToast(serverMessage(e) ?? t('Could not change it.', 'No se ha podido cambiar.'), 'error')
    return false
  } finally {
    toggling.value = false
  }
}
// "Also everyone who already meets it": the pass runs once it is on --
// saved first when there was anything unsaved, so it reads what is stored.
const includeExisting = useAutomationBackfill()
async function confirmActivate(backfillDays: number | null) {
  activateDialog.value = false
  if (!(await setEnabled(true, { quiet: backfillDays !== null }))) return
  const id = b.ruleId.value
  if (backfillDays === null || !id) return
  if ((await includeExisting(id, b.draft.value.rule.name, backfillDays)) !== null) {
    forgetList()
    if (b.ruleId.value === id && !b.dirty.value) await b.load(id, { silent: true })
  }
}
async function activateSegment(testMode: boolean) {
  segmentDialog.value = false
  if (testMode) b.updateRule({ dry_run: true })
  await saveWith({ enabled: true })
}

// ---- the other dialogs
const sendTestOpen = ref(false)
const launchOpen = ref(false)
const deleteOpen = ref(false)
function onDeleted() {
  forgetList()
  deleteOpen.value = false
  leavingOnPurpose = true
  router.push('/automations')
}

// «Pausar en su lugar», from the delete dialog.
async function pauseInstead() {
  deleteOpen.value = false
  await setEnabled(false)
}

// "Duplicate" (Settings): a paused copy of what is stored, opened in its
// place. Anything still unsaved is written first, so the copy is what the
// screen shows; what cannot be written (held, failed, in conflict) stops it.
const duplicating = ref(false)
async function duplicate() {
  const id = b.ruleId.value
  if (!id || duplicating.value) return
  duplicating.value = true
  try {
    if (b.dirty.value) await autosave.flush()
    if (b.dirty.value) {
      showToast(t('Save your changes first: the copy is made from what is saved.', 'Guarda antes los cambios: la copia se hace de lo guardado.'), 'error')
      return
    }
    const copy = await useStaffFetch<{ id: string; name: string }>(`/api/automations/${id}/duplicate`, { method: 'POST', body: { suffix: t('copy', 'copia') } })
    forgetList()
    showToast(t(`"${copy.name}" created, paused`, `«${copy.name}» creada, en pausa`))
    await router.push(`/automations/${copy.id}`)
  } catch (e: any) {
    showToast(serverMessage(e) ?? t('Could not duplicate it.', 'No se ha podido duplicar.'), 'error')
  } finally {
    duplicating.value = false
  }
}

// ---- leaving with unsaved changes
// What is pending is written first; only what could not be (held, failed,
// in conflict) asks before it is left behind.
let leavingOnPurpose = false
// Saving on the way out, which must not move the page to the new id.
let leaving = false
const leaveTo = ref<string | null>(null)
onBeforeRouteLeave(async (to) => {
  if (leavingOnPurpose || !b.dirty.value || leaveTo.value === to.fullPath) return true
  // Same page, new id: the first save of a new automation.
  if (to.path === `/automations/${b.ruleId.value}`) return true
  leaving = true
  try {
    await autosave.flush()
  } finally {
    leaving = false
  }
  if (!b.dirty.value) return true
  leaveTo.value = to.fullPath
  return false
})
function leaveAnyway() {
  const to = leaveTo.value
  leavingOnPurpose = true
  if (to) router.push(to)
}
// Closing or reloading the tab cannot wait for a save: start it, and have the
// browser ask, which gives it the time to land.
function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!b.dirty.value) return
  autosave.flush()
  e.preventDefault()
}
function onKeydown(e: KeyboardEvent) {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    autosave.flush()
  } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !typing && tab.value === 'flow') {
    e.preventDefault()
    b.undo()
  }
}
// A two-finger sideways swipe on a Mac trackpad is the browser's Back. Over a
// step's panel, which does not scroll sideways, it left the builder in the
// middle of editing -- and with nothing unsaved, nothing asked first. So on
// this page a sideways scroll only ever scrolls something that can still move
// that way; the rest of it is swallowed. overscroll-behavior-x is what Chrome
// and Firefox read for the same gesture; Safari goes by the prevented wheel.
function onSidewaysWheel(e: WheelEvent) {
  if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
  for (let el = e.target as HTMLElement | null; el && el !== document.documentElement; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth) continue
    const overflow = getComputedStyle(el).overflowX
    if (overflow !== 'auto' && overflow !== 'scroll') continue
    const canMove = e.deltaX < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    if (canMove) return
  }
  e.preventDefault()
}
let rootOverscroll = ''
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('wheel', onSidewaysWheel, { passive: false })
  document.addEventListener('visibilitychange', onVisibility)
  rootOverscroll = document.documentElement.style.overscrollBehaviorX
  document.documentElement.style.overscrollBehaviorX = 'none'
})
onUnmounted(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('wheel', onSidewaysWheel)
  document.removeEventListener('visibilitychange', onVisibility)
  document.documentElement.style.overscrollBehaviorX = rootOverscroll
})

// ---- header
const isOn = computed(() => b.draft.value.enabled && !noGrowth.value)
// A saved one-off send says where it stands -- scheduled, going out, sent --
// as the Campaigns list does (utils/oneOffSendStatus.ts).
const { timeZone } = useAccountTimeZone()
const sendStatus = computed(() => {
  if (b.isNew.value || !isBroadcastRule(b.draft.value.rule)) return null
  const live = b.stats.value.rule
  return oneOffSendStatus(
    { enabled: b.draft.value.enabled, segment: b.draft.value.rule.segment, segment_last_run_at: b.lastRunAt.value },
    { running: (live?.inside ?? 0) - (live?.failedRuns ?? 0) },
  )
})
// How many patients a group reaches today (an event has no population to count).
const groupCount = computed(() => (audience.isGroup.value ? audience.preview.value?.count : undefined))
// «Borrador» while something is missing to switch it on; «Pausada» once complete.
const statusText = computed(() => {
  if (isOn.value) return t('Active', 'Activa')
  if (noGrowth.value) return t('Paused · no Growth', 'Pausada · sin Growth')
  if (b.isNew.value || b.problems.value.length) return t('Draft', 'Borrador')
  return t('Paused', 'Pausada')
})
// What paused means, on hover: it stops the people inside too, not only the door.
const statusHint = computed(() =>
  !b.isNew.value && !b.draft.value.enabled && !(b.isLead.value && !b.hasGrowth.value)
    ? t('Paused: nobody new enters, and people already inside wait at their current step until you resume it.', 'En pausa: no entra nadie nuevo y quienes ya están dentro esperan en su paso actual hasta que la reanudes.')
    : undefined,
)
const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | undefined
onMounted(() => (clock = setInterval(() => (now.value = Date.now()), 30_000)))
onUnmounted(() => clearInterval(clock))
const savedText = computed(() => {
  // Nothing typed yet: it saves itself once something is.
  if (b.isNew.value) return t('Saves as you edit', 'Se guarda mientras editas')
  if (!b.savedAt.value) return t('Saved', 'Guardado')
  const min = Math.floor((now.value - b.savedAt.value) / 60_000)
  return min < 1 ? t('Saved just now', 'Guardado ahora') : t(`Saved ${min} min ago`, `Guardado hace ${min} min`)
})
const inside = computed(() => b.stats.value.rule?.inside ?? 0)

// A phone gets the steps as a list to read, not a canvas to edit.
const outline = computed(() => {
  const rows: { id: string; depth: number; label: string; branch: string | null }[] = []
  // The branch is named as the canvas names it ("Sí", "Reservó", "No reservó en 7 días"),
  // not with ✓ and ⏱, which said nothing about which event or how long.
  const walk = (parentId: string | null, branch: string | null, depth: number) => {
    for (const s of chainOf(b.draft.value.steps, parentId, branch)) {
      rows.push({ id: s.id, depth, label: stepTitle(t, s, b.lookup.value), branch: s.position === 0 && parentId && branch ? outletLabel(t, b.stepsById.value.get(parentId), branch) : null })
      const outlets = OUTLETS[s.action_type]
      if (outlets) for (const o of outlets) walk(s.id, o, depth + 1)
    }
  }
  walk(null, null, 0)
  return rows
})
const sheetOpen = computed(() => !wide.value && b.selection.value !== null && tab.value === 'flow')
</script>

<template>
  <div class="relative flex h-full min-h-0 flex-col bg-surface-page" @focusout="onFocusOut">
    <!-- The shared empty state, so a missing automation or a failed load
    reads as an answer with a way out, not a page that did not render. -->
    <UiEmptyState
      v-if="b.missing.value"
      :title="t('This automation does not exist, or is not yours.', 'Esta automatización no existe o no es tuya.')"
      data-test="automation-missing"
    >
      <template #actions>
        <UiBtn @click="navigateTo('/automations')">{{ t('Back to automations', 'Volver a automatizaciones') }}</UiBtn>
      </template>
    </UiEmptyState>
    <UiEmptyState
      v-else-if="b.loadError.value"
      :title="t('This automation could not be loaded', 'No se ha podido cargar la automatización')"
      :description="b.loadError.value"
      role="alert"
    >
      <template #actions>
        <UiBtn @click="init()">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </template>
    </UiEmptyState>

    <template v-else>
      <!-- «Lujo y simplicidad»: the name, its state in words, and one
      primary action -- Activar while it is off. Pausing, launching for one
      patient, duplicating and deleting are rarer, so they live in «···». -->
      <header class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 bg-surface px-4 pb-1 pt-3 sm:px-6">
        <UiIconBtn icon="chevron-left" size="md" to="/automations" class="-ml-2" :label="t('Back to automations', 'Volver a Automatizaciones')" data-test="back" />
        <input
          :value="b.draft.value.rule.name"
          :size="Math.min(40, Math.max(8, Math.ceil(b.draft.value.rule.name.length * 0.9)))"
          class="h-9 min-w-0 max-w-[460px] rounded-ctl border border-transparent bg-transparent px-1.5 text-[18px] [field-sizing:content] font-semibold tracking-tightTitle text-ink-900 hover:border-line-control focus:border-brand focus:outline-none touch:h-11"
          :aria-label="t('Automation name', 'Nombre de la automatización')"
          data-test="automation-name"
          @input="b.updateRule({ name: ($event.target as HTMLInputElement).value })"
        />
        <span
          class="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13.5px]"
          :class="isOn ? 'text-ink-900' : 'text-ink-muted'"
          :data-tip="statusHint"
          data-test="automation-status"
          :data-active="String(isOn)"
        >
          <span class="h-1.5 w-1.5 rounded-full" :class="isOn ? 'bg-ink-900' : 'border border-current'" aria-hidden="true" />
          <span v-if="sendStatus" :data-test="`builder-send-status-${sendStatus.state}`">{{ oneOffSendLabel(sendStatus, t, timeZone) }}</span>
          <span v-else data-test="enabled-label">{{ statusText }}</span>
        </span>
        <span v-if="groupCount !== undefined" class="whitespace-nowrap text-[13.5px] text-ink-muted" data-test="builder-count">· <span class="tabular-nums">{{ groupCount }}</span> {{ t('patients', 'pacientes') }}</span>
        <span v-if="b.draft.value.rule.dry_run" class="whitespace-nowrap text-[13.5px] text-ink-muted" data-test="badge-test">· {{ t('Test mode', 'Modo prueba') }}</span>
        <!-- In place of a Save button: it saves itself, and says when it
        could not. -->
        <UiAutoSaveStatus class="ml-auto" :state="autosave.state.value" :message="autosave.message.value" :saved-label="savedText" @retry="autosave.flush()">
          <UiBtn
            v-if="autosave.state.value === 'held' && held"
            size="sm"
            class="shrink-0"
            data-test="save-review"
            @click="reviewHeld"
          >{{ t('Review', 'Revisar') }}</UiBtn>
          <template v-if="autosave.state.value === 'conflict'">
            <UiBtn size="sm" class="shrink-0" data-test="conflict-reload" @click="loadLatest">{{ t('Load the latest', 'Cargar la última') }}</UiBtn>
            <UiBtn size="sm" class="shrink-0" data-test="conflict-keep" @click="keepMine">{{ t('Keep mine', 'Quedarme con la mía') }}</UiBtn>
          </template>
        </UiAutoSaveStatus>
        <!-- Why it cannot be switched on, in words and one click from the
        list of what is missing: hover is no help on a tablet. -->
        <button
          v-if="b.loaded.value && !isOn && switchReason"
          type="button"
          class="inline-flex max-w-[320px] items-center gap-1.5 truncate text-[13px] text-ink-muted hover:text-ink-900 touch:min-h-11"
          :data-tip="switchReason"
          data-test="automation-enabled-why"
          @click="noGrowth ? undefined : (problems = b.problems.value)"
        >
          <svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z M12 9v4 M12 17h.01" /></svg>
          <!-- Narrower than a wide screen, the icon alone, with the reason on hover. -->
          <span class="truncate max-2xl:sr-only">{{ switchReason }}</span>
        </button>
        <UiBtn class="hidden sm:inline-flex" data-test="send-test" @click="sendTestOpen = true">{{ t('Send test', 'Enviar prueba') }}</UiBtn>
        <UiBtn
          v-if="!isOn"
          variant="primary"
          :class="switchReason ? 'opacity-50' : ''"
          :disabled="!b.loaded.value || noGrowth || toggling || acting"
          :aria-busy="toggling || undefined"
          data-test="automation-activate"
          @click="toggleEnabled"
        >{{ t('Switch on', 'Activar') }}</UiBtn>
        <UiMenu v-if="b.loaded.value" :label="t('More actions', 'Más acciones')" cy="automation-menu">
          <UiMenuItem v-if="isOn" data-test="menu-pause" :disabled="toggling" @select="toggleEnabled">{{ t('Pause', 'Pausar') }}</UiMenuItem>
          <UiMenuItem
            data-test="menu-launch"
            :disabled="!b.ruleId.value || b.isLead.value || !isOn"
            :note="b.ruleId.value && !b.isLead.value && !isOn ? t('Switch it on first: nobody can enter it while it is paused.', 'Actívala antes: en pausa no puede entrar nadie.') : undefined"
            @select="launchOpen = true"
          >{{ t('Launch for one patient…', 'Lanzar para un paciente…') }}</UiMenuItem>
          <UiMenuItem class="sm:hidden" data-test="menu-send-test" @select="sendTestOpen = true">{{ t('Send test', 'Enviar prueba') }}</UiMenuItem>
          <UiMenuItem v-if="b.ruleId.value" data-test="menu-duplicate" :disabled="duplicating" @select="duplicate">{{ duplicating ? t('Duplicating…', 'Duplicando…') : t('Duplicate', 'Duplicar') }}</UiMenuItem>
          <template v-if="b.ruleId.value">
            <div class="my-1 h-px bg-line-divider" />
            <UiMenuItem danger data-test="menu-delete" @select="deleteOpen = true">{{ t('Delete…', 'Eliminar…') }}</UiMenuItem>
          </template>
        </UiMenu>
      </header>

      <nav v-glide role="tablist" class="flex shrink-0 gap-7 border-b border-line bg-surface px-4 sm:px-6">
        <button
          v-for="x in [
            { key: 'flow', label: t('Flow', 'Flujo') },
            { key: 'people', label: t('People', 'Personas'), count: inside || null },
            { key: 'history', label: t('History', 'Historial') },
            { key: 'settings', label: t('Settings', 'Ajustes') },
          ]"
          :key="x.key"
          type="button"
          role="tab"
          :aria-selected="tab === x.key"
          :disabled="x.key !== 'flow' && x.key !== 'settings' && b.isNew.value"
          class="-mb-px flex h-11 items-baseline gap-1.5 border-b-2 pt-3 text-[14.5px] font-normal disabled:cursor-not-allowed disabled:opacity-50"
          :class="tab === x.key ? 'border-brand text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
          :data-test="`tab-${x.key}`"
          @click="setTab(x.key as 'flow')"
        >{{ x.label }} <span v-if="'count' in x && x.count" class="tabular-nums text-[13px] text-ink-muted">{{ x.count }}</span></button>
      </nav>

      <!-- The trigger and the first steps, in place. This was the page colour
      pulsing over the page colour, which showed nothing at all. -->
      <div v-if="!b.loaded.value" class="flex flex-1 flex-col items-center gap-6 p-10" aria-busy="true" data-test="automation-loading">
        <UiSkeleton class="h-[86px] w-[260px] rounded-card" />
        <UiSkeleton class="h-[74px] w-[260px] rounded-card" />
        <UiSkeleton class="h-[74px] w-[260px] rounded-card" />
      </div>

      <template v-else-if="tab === 'flow'">
        <p v-if="fromAi" class="shrink-0 border-b border-warning-border bg-warning-bg px-5 py-2 text-[12.5px] text-warning-text" role="note" data-test="ai-draft-note">
          {{ t('Drafted by AI and switched off. Check every step and message, fill in anything in [square brackets], and complete what it could not choose for you. Nothing is sent until you switch it on.', 'Creada con IA y desactivada. Revisa cada paso y cada mensaje, completa lo que esté [entre corchetes] y lo que no ha podido elegir por ti. No se envía nada hasta que la actives.') }}
        </p>
        <p v-if="b.delayNowWaits.value" class="shrink-0 border-b border-warning-border bg-warning-bg px-5 py-2 text-[12.5px] text-warning-text" data-test="delay-note">
          {{ t('Before, the "Wait" steps of this automation were ignored and everything was sent at once. Now they really wait.', 'Antes, los pasos de «Esperar» de esta automatización se ignoraban y todo se enviaba a la vez. Ahora esperan de verdad.') }}
        </p>
        <div v-if="phone" class="flex-1 overflow-y-auto p-4" data-test="flow-outline">
          <p class="mb-3 text-[12.5px] text-ink-muted">{{ t('On a phone, automations are shown as a list of steps. Edit them on a tablet or computer.', 'En el móvil las automatizaciones se ven como lista de pasos. Edítalas en una tablet o un ordenador.') }}</p>
          <ol class="flex flex-col gap-1.5">
            <li v-for="row in outline" :key="row.id" class="rounded-ctl border border-line bg-surface px-3 py-2 text-[13px] text-ink-900" :style="{ marginLeft: `${row.depth * 16}px` }">
              <UiPill v-if="row.branch" class="mr-1.5">{{ row.branch }}</UiPill>{{ row.label }}
            </li>
          </ol>
        </div>
        <div v-else class="relative flex min-h-0 flex-1">
          <div class="relative min-w-0 flex-1">
            <AutomationsFlowCanvas :popover-menu="wide" />
          </div>
          <!-- Wide enough to edit a step in (half the space, up to 600px),
               with the flow still beside it. -->
          <aside v-if="wide && b.selection.value" class="w-[min(600px,50%)] shrink-0 border-l border-line bg-surface shadow-drawer" :aria-label="t('Selected step', 'Paso seleccionado')">
            <AutomationsInspector @close="b.selection.value = null" />
          </aside>
          <!-- Narrower than that, the same drawer over the canvas, closed with Done. -->
          <div v-if="sheetOpen" class="absolute inset-0 z-10 bg-scrim/20" aria-hidden="true" @click="b.selection.value = null" />
          <div
            v-if="sheetOpen"
            role="dialog"
            :aria-label="t('Selected step', 'Paso seleccionado')"
            class="absolute inset-y-0 right-0 z-20 flex w-full max-w-[600px] flex-col border-l border-line bg-surface shadow-drawer"
            data-test="inspector-sheet"
          >
            <AutomationsInspector sheet @close="b.selection.value = null" />
          </div>
        </div>
      </template>

      <AutomationsPeopleTab
        v-else-if="tab === 'people'"
        :initial-run-id="typeof route.query.run === 'string' ? route.query.run : null"
        @changed="b.ruleId.value && b.load(b.ruleId.value, { silent: true })"
        @open-run="(id) => router.replace({ query: { ...route.query, run: id ?? undefined } })"
      />
      <AutomationsHistoryTab v-else-if="tab === 'history'" />
      <AutomationsSettingsTab v-else-if="tab === 'settings'" />

    </template>

    <AutomationsRemovedStepsDialog v-if="people" :people="people" :titles="removedTitles" :busy="acting" @confirm="confirmRemoved" @cancel="dismissPeople" />
    <!-- On a live automation whose edits are held, the way out is to pause
    it: then what is on screen can be saved, incomplete or not. -->
    <AutomationsProblemsDialog
      v-if="problems"
      :problems="problems"
      :where="stepWhere"
      :draft-label="live && (b.dirty.value || b.isNew.value) ? t('Pause it and save', 'Pausarla y guardar') : null"
      :busy="acting"
      @draft="b.dirty.value || b.isNew.value ? saveAsDraft() : (problems = null)"
      @review="gotoStep(problems![0]?.stepId ?? null)"
      @goto="gotoStep"
    />
    <AutomationsActivateDialog
      v-if="activateDialog"
      :name="b.draft.value.rule.name"
      :trigger="b.draft.value.rule.trigger"
      :filters="b.draft.value.rule.filters"
      :lookup="b.lookup.value"
      :is-marketing="b.draft.value.rule.is_marketing"
      :dry-run="b.draft.value.rule.dry_run"
      :inside="inside"
      :rule-id="b.ruleId.value"
      @confirm="confirmActivate"
      @cancel="activateDialog = false"
    />
    <AutomationsSegmentActivateDialog
      v-if="segmentDialog"
      :filters="b.draft.value.rule.segment?.filters ?? {}"
      :named="b.draft.value.rule.segment"
      :is-marketing="b.draft.value.rule.is_marketing"
      :schedule="b.draft.value.rule.segment?.schedule"
      :daily-limit="b.draft.value.rule.segment?.daily_limit ?? null"
      :rule-id="b.ruleId.value"
      :entry-mode="b.draft.value.rule.entry_mode"
      :busy="acting"
      @activate="activateSegment"
      @cancel="segmentDialog = false"
    />
    <AutomationsSendTestDialog v-if="sendTestOpen" @close="sendTestOpen = false" />
    <AutomationsLaunchDialog v-if="launchOpen && b.ruleId.value" :rule-id="b.ruleId.value" @close="launchOpen = false" @launched="launchOpen = false" />
    <AutomationsDeleteDialog v-if="deleteOpen && b.ruleId.value" :rule-id="b.ruleId.value" :name="b.draft.value.rule.name" :inside="inside" :enabled="b.draft.value.enabled" @deleted="onDeleted" @cancel="deleteOpen = false" @pause="pauseInstead" />
    <UiConfirmDialog
      v-if="leaveTo"
      :title="t('Leave without saving?', '¿Salir sin guardar?')"
      :confirm-label="t('Leave without saving', 'Salir sin guardar')"
      :cancel-label="t('Stay', 'Quedarme')"
      @confirm="leaveAnyway"
      @cancel="leaveTo = null"
    >
      <p class="text-[14px] leading-relaxed text-ink-500" data-test="leave-summary">
        {{ b.changedStepCount.value
          ? t(`You have changes in ${b.changedStepCount.value} step${b.changedStepCount.value === 1 ? '' : 's'} that will be lost.`, `Tienes cambios en ${b.changedStepCount.value} paso${b.changedStepCount.value === 1 ? '' : 's'} que se perderán.`)
          : t('Your changes will be lost.', 'Tus cambios se perderán.') }}
      </p>
    </UiConfirmDialog>
  </div>
</template>
