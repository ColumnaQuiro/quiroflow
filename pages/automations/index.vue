<script setup lang="ts">
import { isLeadAtom, type TriggerAtom } from '~/utils/automationTrigger'
import { atomTitle } from '~/utils/automationTriggerText'
import { isBroadcastRule } from '~/composables/useAutomationBuilder'
import { emptyLookup, filtersText, triggerDetail, type NameLookup } from '~/utils/automationDescribe'
import type { Problem } from '~/utils/automationTree'
import { serverMessage } from '~/utils/serverMessage'
import { normalizeSearchTerm } from '~/utils/searchText'
import { oneOffSendLabel, oneOffSendStatus } from '~/utils/oneOffSendStatus'
import { FLOW_TEMPLATES, type AutomationTemplate } from '~/utils/automationTemplates'
import { say } from '~/utils/automationCatalog'

// Automations: every message and task that goes out on its own -- after an
// appointment, on a birthday, to a group of patients, to a new lead. Replaces
// Campaigns and Growth > Automations: this list is what Campaigns was, and
// each row opens the builder.

useHead({ title: 'Automations' })

const t = useT()
const route = useRoute()
const router = useRouter()
const teamDir = useTeamDirectory()
const typeDir = useAppointmentTypeDirectory()
const { showToast } = useToast()

interface Row {
  id: string
  name: string
  trigger_event: string
  trigger: TriggerAtom
  enabled: boolean
  filters: Record<string, any>
  is_marketing: boolean
  dry_run: boolean
  segment: any
  created_at: string
  stepCount: number
  stepTypes: string[]
  hasConditions: boolean
  usesRuns: boolean
  segment_last_run_at: string | null
  /** A capped one-off send with people left for another day. */
  carryingOver: boolean
  /** Why it cannot be switched on, [en, es] each: empty when it can (or is on). */
  blockers?: [string, string][]
}
interface Stats {
  inside: number
  failedRuns: number
  entered: number
  converted: number
  booked: number
  whatsapp: { sent: number; delivered: number; read: number; failed: number; recorded: number }
  email: { sent: number; delivered: number; opened: number; clicked: number; bounced: number; failed: number; recorded: number }
}

interface ListResponse {
  rules: Row[]
  stats: Record<string, Stats>
  canReadWhatsApp: boolean
  hasGrowth: boolean
  delayChanged: { id: string; name: string }[]
}

const rules = ref<Row[]>([])
const stats = ref<Record<string, Stats>>({})
const canReadWhatsApp = ref(true)
const hasGrowth = ref(true)
const delayChanged = ref<{ id: string; name: string }[]>([])
const loading = ref(true)
const loadError = ref('')
const lookup = ref<NameLookup>(emptyLookup())

// The last list this tab loaded, kept for the session: going into an
// automation and back shows it at once while a fresh one loads behind it,
// rather than a skeleton for the second or so the endpoint takes. Keyed by
// account, so signing in as someone else never shows the previous clinic's.
const accountId = useAccountStore().accountId
const cached = useState<{ accountId: string | null; list: ListResponse; lookup: NameLookup } | null>('automations-list', () => null)

function apply(res: ListResponse) {
  rules.value = res.rules
  stats.value = res.stats
  canReadWhatsApp.value = res.canReadWhatsApp
  hasGrowth.value = res.hasGrowth
  delayChanged.value = res.delayChanged
}

if (cached.value && cached.value.accountId === accountId) {
  apply(cached.value.list)
  lookup.value = cached.value.lookup
  loading.value = false
}

async function load() {
  try {
    const res = await useStaffFetch<ListResponse>('/api/automations')
    apply(res)
    loadError.value = ''
    cached.value = { accountId, list: res, lookup: lookup.value }
  } catch (e) {
    // A failed refresh over a list already on screen leaves it there.
    if (loading.value) loadError.value = serverMessage(e) ?? t('Could not load the automations.', 'No se han podido cargar las automatizaciones.')
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  // An old Executions link (/growth/automations?run=…) lands on the run's own
  // automation, on its People tab.
  if (typeof route.query.run === 'string') {
    try {
      const res = await useStaffFetch<{ run: { ruleId: string } }>(`/api/automations/runs/${route.query.run}`)
      return router.replace(`/automations/${res.run.ruleId}?tab=people&run=${route.query.run}`)
    } catch {
      // Not found: fall through to the list.
    }
  }
  if (route.query.tab === 'executions' || route.query.filter === 'failed') filter.value = 'failed'
  load()
  const [types, members] = await Promise.all([
    typeDir.read(),
    teamDir.read('active'),
  ])
  lookup.value = {
    ...lookup.value,
    appointmentTypes: (types.data ?? []) as { id: string; name: string }[],
    practitioners: ((members.data ?? []) as { id: string; full_name: string; is_practitioner: boolean }[]).filter((m) => m.is_practitioner),
    members: (members.data ?? []) as { id: string; full_name: string }[],
    clinics: useAccountStore().clinics.map((c) => ({ id: c.id, name: c.name })),
  }
  if (cached.value?.accountId === accountId) cached.value = { ...cached.value, lookup: lookup.value }
})

// ---- one-off sends and ongoing automations: two tabs of the same list
type View = 'automations' | 'sends'
const view = computed<View>(() => (route.query.view === 'sends' ? 'sends' : 'automations'))
function setView(next: View) {
  router.replace({ query: { ...route.query, view: next === 'sends' ? 'sends' : undefined } })
}
const inView = (r: Row) => isBroadcastRule(r) === (view.value === 'sends')
const viewCounts = computed(() => ({ sends: rules.value.filter((r) => isBroadcastRule(r)).length, automations: rules.value.filter((r) => !isBroadcastRule(r)).length }))

// ---- filters
// Behind one funnel (AutomationsListFilter): Estado, Para and Canal. What is
// on is listed beside it, each with its ×.
type Filter = 'all' | 'active' | 'paused' | 'failed'
type Audience = '' | 'patients' | 'leads'
const filter = ref<Filter>('all')
const audience = ref<Audience>('')
const channelFilter = ref<string[]>([])
const search = ref('')
const lockedLead = (r: Row) => isLeadAtom(r.trigger) && !hasGrowth.value
const isActive = (r: Row) => r.enabled && !lockedLead(r)
// Counted within the open tab, as the list below is.
const counts = computed(() => {
  const here = rules.value.filter(inView)
  return {
    all: here.length,
    active: here.filter(isActive).length,
    paused: here.filter((r) => !isActive(r)).length,
    failed: here.filter((r) => (stats.value[r.id]?.failedRuns ?? 0) > 0).length,
  }
})
const visible = computed(() => {
  const q = normalizeSearchTerm(search.value.trim())
  return rules.value.filter((r) => {
    if (!inView(r)) return false
    if (filter.value === 'active' && !isActive(r)) return false
    if (filter.value === 'paused' && isActive(r)) return false
    if (audience.value === 'patients' && isLeadAtom(r.trigger)) return false
    if (audience.value === 'leads' && !isLeadAtom(r.trigger)) return false
    if (filter.value === 'failed' && !(stats.value[r.id]?.failedRuns ?? 0)) return false
    if (channelFilter.value.length && !channelFilter.value.some((c) => r.stepTypes.includes(c))) return false
    if (q && !normalizeSearchTerm(`${r.name} ${atomTitle(t, r.trigger, r.filters)}`).includes(q)) return false
    return true
  })
})
const appliedFilters = computed(() => {
  const out: { key: string; label: string; clear: () => void }[] = []
  const words: Record<Filter, string> = { all: '', active: t('Active', 'Activas'), paused: t('Paused', 'Pausadas'), failed: t('With failures', 'Con fallos') }
  if (filter.value !== 'all') out.push({ key: 'status', label: words[filter.value], clear: () => (filter.value = 'all') })
  if (audience.value) out.push({ key: 'audience', label: audience.value === 'leads' ? t('Leads only', 'Solo leads') : t('Patients only', 'Solo pacientes'), clear: () => (audience.value = '') })
  for (const c of channelFilter.value) out.push({ key: c, label: c === 'email' ? t('Email', 'Email') : 'WhatsApp', clear: () => (channelFilter.value = channelFilter.value.filter((x) => x !== c)) })
  return out
})
// A tab of its own has its own filters: switching tabs starts clean.
watch(view, () => {
  filter.value = 'all'
  audience.value = ''
  channelFilter.value = []
  selected.value = new Set()
})

// ---- what each row says
// A send's dates on the clinic's clock, as the builder sets them.
const { timeZone } = useAccountTimeZone()
// Draft, scheduled, sending, paused or sent -- from the row as it is now, so
// switching a scheduled send off says "Draft" at once.
function sendStatus(r: Row) {
  if (!isBroadcastRule(r)) return null
  const s = stats.value[r.id]
  return oneOffSendStatus(r, { running: (s?.inside ?? 0) - (s?.failedRuns ?? 0), carryingOver: r.carryingOver })
}
// «Canales»: what its steps do, one grey icon each, in this order.
const CHANNEL_ORDER = ['tag', 'notify', 'whatsapp_template', 'email', 'webhook', 'lead_stage']
const channelTypes = (r: Row) => CHANNEL_ORDER.filter((c) => r.stepTypes.includes(c))
/** "Cuándo": what starts it, and anything narrowing that. */
function whenText(r: Row) {
  const detail = r.trigger.subject === 'group' ? triggerDetail(t, { ...r, segment: r.segment } as never, lookup.value) : filtersText(t, r.filters, lookup.value)
  return detail ? `${atomTitle(t, r.trigger, r.filters)} · ${detail}` : atomTitle(t, r.trigger, r.filters)
}
/** The word beside the status dot. */
function statusWord(r: Row) {
  if (lockedLead(r)) return t('Paused · no Growth', 'Pausada · sin Growth')
  const send = sendStatus(r)
  if (send) return oneOffSendLabel(send, t, timeZone.value)
  return isActive(r) ? t('Active', 'Activa') : t('Paused', 'Pausada')
}
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)} %` : '—')
function third(r: Row): { value: string; label: string } {
  const s = stats.value[r.id]
  if (r.dry_run) return { value: String((s?.whatsapp.recorded ?? 0) + (s?.email.recorded ?? 0)), label: t('recorded (test)', 'registrados (prueba)') }
  if (isLeadAtom(r.trigger)) return { value: String(s?.converted ?? 0), label: t('became patients', 'reservaron') }
  // A send's goal: who booked within two weeks of receiving it.
  if (isBroadcastRule(r) && s?.entered) return { value: `${s.booked} / ${s.entered}`, label: t('booked', 'reservaron') }
  if (canReadWhatsApp.value && s?.whatsapp.sent) return { value: pct(s.whatsapp.read, s.whatsapp.sent), label: t('read', 'leídos') }
  if (s?.email.sent) return { value: pct(s.email.opened, s.email.delivered), label: t('emails opened', 'emails abiertos') }
  const sent = (s?.whatsapp.sent ?? 0) + (s?.email.sent ?? 0)
  return { value: sent ? String(sent) : '—', label: sent ? t('sent', 'enviados') : '' }
}

// ---- switching on and off
// Optimistic: the switch moves at once and moves back if the server refuses.
// Switching on says first what will happen (AutomationsActivateDialog, or the
// segment's own count); pausing is always safe, so it just happens.
const toggling = ref<string | null>(null)
const problems = ref<{ ruleId: string; list: Problem[] } | null>(null)
const segmentFor = ref<Row | null>(null)
const activateFor = ref<Row | null>(null)
/** Why this row's switch cannot be switched on, in words; '' when it can. */
function blockedReason(r: Row) {
  if (isActive(r)) return ''
  if (lockedLead(r)) return t('Lead automations need Growth', 'Las automatizaciones de leads necesitan Growth')
  const first = r.blockers?.[0]
  if (!first) return ''
  const more = (r.blockers?.length ?? 0) - 1
  return t(first[0], first[1]) + (more > 0 ? t(` (and ${more} more)`, ` (y ${more} más)`) : '')
}
function toggle(r: Row) {
  if (toggling.value || blockedReason(r)) return
  if (r.enabled) return setEnabled(r, false)
  if (r.trigger.subject === 'group') segmentFor.value = r
  else activateFor.value = r
}
/** True once the server has it as asked. `quiet`: no toast, someone else says what happened. */
async function setEnabled(r: Row, on: boolean, opts: { quiet?: boolean } = {}): Promise<boolean> {
  toggling.value = r.id
  r.enabled = on
  try {
    await useStaffFetch(`/api/automations/${r.id}/enabled`, { method: 'POST', body: { enabled: on } })
    if (on) r.blockers = []
    if (!opts.quiet) showToast(on ? t(`"${r.name}" is on`, `«${r.name}» activada`) : t(`"${r.name}" is paused`, `«${r.name}» pausada`))
    return true
  } catch (e: any) {
    r.enabled = !on
    if (e?.data?.data?.problems) problems.value = { ruleId: r.id, list: e.data.data.problems }
    else showToast(serverMessage(e) ?? t('Could not change it.', 'No se ha podido cambiar.'), 'error')
    return false
  } finally {
    toggling.value = null
  }
}
// "Also everyone who already meets it": the pass runs once it is on.
const includeExisting = useAutomationBackfill()
async function confirmActivate(backfillDays: number | null) {
  const r = activateFor.value
  activateFor.value = null
  if (!r) return
  if (!(await setEnabled(r, true, { quiet: backfillDays !== null }))) return
  if (backfillDays !== null && (await includeExisting(r.id, r.name, backfillDays)) !== null) await load()
}
async function activateSegment(testMode: boolean) {
  const r = segmentFor.value
  if (!r) return
  segmentFor.value = null
  if (!testMode || r.dry_run) return setEnabled(r, true)
  // Test mode is a change to the automation, not only to the switch: saved
  // whole, then the list reloaded to show it.
  toggling.value = r.id
  r.enabled = true
  try {
    const full = await useStaffFetch<{ rule: any; steps: any[] }>(`/api/automations/${r.id}`)
    await useStaffFetch(`/api/automations/${r.id}`, { method: 'PUT', body: { rule: { ...full.rule, dry_run: true }, steps: full.steps, enabled: true } })
    await load()
  } catch (e: any) {
    r.enabled = false
    if (e?.data?.data?.problems) problems.value = { ruleId: r.id, list: e.data.data.problems }
    else showToast(serverMessage(e) ?? t('Could not switch it on.', 'No se ha podido activar.'), 'error')
  } finally {
    toggling.value = null
  }
}

// ---- the row's «···»: everything that is done to one automation
const { ask } = useConfirm()
const deleteFor = ref<Row | null>(null)
function onDeleted() {
  const r = deleteFor.value
  deleteFor.value = null
  if (!r) return
  rules.value = rules.value.filter((x) => x.id !== r.id)
  cached.value = null
  showToast(t(`"${r.name}" deleted`, `«${r.name}» eliminada`))
}
async function pauseInstead() {
  const r = deleteFor.value
  deleteFor.value = null
  if (r) await setEnabled(r, false)
}
const duplicating = ref<string | null>(null)
async function duplicate(r: Row) {
  if (duplicating.value) return
  duplicating.value = r.id
  try {
    const copy = await useStaffFetch<{ id: string; name: string }>(`/api/automations/${r.id}/duplicate`, { method: 'POST', body: { suffix: t('copy', 'copia') } })
    cached.value = null
    router.push(`/automations/${copy.id}`)
  } catch (e) {
    showToast(serverMessage(e) ?? t('Could not duplicate it.', 'No se ha podido duplicar.'), 'error')
  } finally {
    duplicating.value = null
  }
}

// ---- ticking several (canvas row 1, «Selección en bloque»): the toolbar
// becomes what can be done to all of them at once.
const selected = ref<Set<string>>(new Set())
const selectedRows = computed(() => visible.value.filter((r) => selected.value.has(r.id)))
const allSelected = computed(() => visible.value.length > 0 && visible.value.every((r) => selected.value.has(r.id)))
function toggleRow(id: string) {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}
function toggleAll() {
  selected.value = allSelected.value ? new Set() : new Set(visible.value.map((r) => r.id))
}
// A filter or a search that hides a ticked row unticks it: what the bar acts
// on is always what is on screen.
watch(visible, (rows) => {
  const shown = new Set(rows.map((r) => r.id))
  if ([...selected.value].some((id) => !shown.has(id))) selected.value = new Set([...selected.value].filter((id) => shown.has(id)))
})
const bulkBusy = ref(false)
async function bulkEnable(on: boolean) {
  const targets = selectedRows.value.filter((r) => (on ? !isActive(r) : r.enabled))
  if (!targets.length) {
    showToast(on ? t('They are all on already.', 'Ya están todas activas.') : t('They are all paused already.', 'Ya están todas pausadas.'))
    return
  }
  const blocked = on ? targets.filter((r) => blockedReason(r)) : []
  const go = targets.filter((r) => !blocked.includes(r))
  if (on && go.length) {
    const ok = await ask({
      title: go.length === 1 ? t(`Switch on "${go[0]!.name}"?`, `¿Activar «${go[0]!.name}»?`) : t(`Switch on ${go.length} automations?`, `¿Activar ${go.length} automatizaciones?`),
      body: t('From now on each one starts by itself when what starts it happens. Nobody who already met it before now goes in.', 'Desde ahora cada una se lanza sola cuando pase lo que la inicia. Quien ya lo cumplía antes no entra.'),
      confirmLabel: t('Switch on', 'Activar'),
      cancelLabel: t('Cancel', 'Cancelar'),
    })
    if (!ok) return
  }
  bulkBusy.value = true
  let done = 0
  for (const r of go) if (await setEnabled(r, on, { quiet: true })) done += 1
  bulkBusy.value = false
  selected.value = new Set()
  if (done) showToast(on ? t(`${done} switched on`, `${done} activadas`) : t(`${done} paused`, `${done} pausadas`))
  if (blocked.length) showToast(t(`${blocked.length} cannot be switched on yet: open them to finish them.`, `${blocked.length} aún no se pueden activar: ábrelas para completarlas.`), 'error')
}
async function bulkDelete() {
  const targets = selectedRows.value
  if (!targets.length) return
  const inside = targets.reduce((n, r) => n + (r.usesRuns ? (stats.value[r.id]?.inside ?? 0) : 0), 0)
  const ok = await ask({
    title: targets.length === 1 ? t(`Delete "${targets[0]!.name}"?`, `¿Eliminar «${targets[0]!.name}»?`) : t(`Delete ${targets.length} automations?`, `¿Eliminar ${targets.length} automatizaciones?`),
    body:
      (inside === 1
        ? t('1 person is inside: they leave now and receive nothing more. ', 'Hay 1 persona dentro: salen ahora y no reciben nada más. ')
        : inside > 1
          ? t(`${inside} people are inside: they leave now and receive nothing more. `, `Hay ${inside} personas dentro: salen ahora y no reciben nada más. `)
          : '') +
      t('What was already sent stays on their record and in the Inbox. It cannot be undone.', 'Lo ya enviado se queda en su ficha y en la Bandeja. No se puede deshacer.'),
    confirmLabel: t('Delete', 'Eliminar'),
    cancelLabel: t('Cancel', 'Cancelar'),
    danger: true,
  })
  if (!ok) return
  bulkBusy.value = true
  const gone: string[] = []
  for (const r of targets) {
    try {
      await useStaffFetch(`/api/automations/${r.id}`, { method: 'DELETE', query: { expectedInside: stats.value[r.id]?.inside ?? 0 } })
      gone.push(r.id)
    } catch (e) {
      showToast(serverMessage(e) ?? t(`Could not delete "${r.name}".`, `No se ha podido eliminar «${r.name}».`), 'error')
    }
  }
  bulkBusy.value = false
  rules.value = rules.value.filter((x) => !gone.includes(x.id))
  selected.value = new Set()
  cached.value = null
  if (gone.length) showToast(gone.length === 1 ? t('1 deleted', '1 eliminada') : t(`${gone.length} deleted`, `${gone.length} eliminadas`))
}

// ---- «Nueva automatización»: from scratch, from a template, or with AI.
const newOpen = ref(false)
// «Desde cero»: a name and what starts it (AutomationsNewDialog).
const newDialogOpen = ref(false)
const newRoot = ref<HTMLElement | null>(null)
function onDocPointer(e: PointerEvent) {
  if (newOpen.value && newRoot.value && !newRoot.value.contains(e.target as Node)) newOpen.value = false
}
onMounted(() => document.addEventListener('pointerdown', onDocPointer))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointer))
function pickNew(fn: () => void) {
  newOpen.value = false
  fn()
}

// ---- the empty list: three templates most clinics start with, one click each.
const SUGGESTED = ['reminder-24h', 'win-back-after-visit', 'ask-for-review']
const suggested = computed(() => SUGGESTED.map((k) => FLOW_TEMPLATES.find((x) => x.key === k)).filter((x): x is AutomationTemplate => !!x))
const fromTemplate = useCreateFromTemplate()
async function useSuggested(tpl: AutomationTemplate) {
  const id = await fromTemplate.create(tpl)
  if (id) onCreated(id)
  else if (fromTemplate.error.value) showToast(fromTemplate.error.value, 'error')
}

// ?templates=1 opens the gallery (Reputation's "Set it up" for the satisfaction check).
const templatesOpen = ref(useRoute().query.templates === '1')
function onCreated(id: string) {
  cached.value = null
  templatesOpen.value = false
  router.push(`/automations/${id}`)
}

// "Create with AI": the draft opens in the builder, unsaved.
const aiOpen = ref(false)
const { can } = usePermission()
const canDraft = computed(() => can('communication_config'))
// Server-rendered, the button shows before the page answers clicks, and a
// click then does nothing at all. Enabled once mounted.
const hydrated = ref(false)
onMounted(() => (hydrated.value = true))

// The banner about old rules whose waits now wait. Dismissed per viewer: it
// is news once, not a standing warning.
const BANNER_KEY = 'quiroflow-automations-delay-banner'
const bannerHidden = ref(false)
const bannerOpen = ref(false)
onMounted(() => {
  try {
    bannerHidden.value = localStorage.getItem(BANNER_KEY) === '1'
  } catch {
    bannerHidden.value = false
  }
})
function hideBanner() {
  bannerHidden.value = true
  try {
    localStorage.setItem(BANNER_KEY, '1')
  } catch {
    // Private mode: hidden for this visit only.
  }
}
</script>

<template>
  <div class="flex h-full flex-col">
    <!-- The screen's name is in the top bar from lg up; below it the clinic
    takes that place, so the heading stays for a phone and a screen reader. -->
    <h1 class="px-4 pt-4 text-[18px] font-semibold tracking-tightTitle text-ink-900 sm:px-6 lg:sr-only">{{ t('Automations', 'Automatizaciones') }}</h1>

    <div class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-3 sm:px-6 lg:px-10 lg:pt-8">
      <div class="mx-auto flex max-w-[1160px] flex-col">
        <!-- Two tabs, and the one thing to do here: a purple «Nueva …»
        (canvas «Automatizaciones · propuesta», row 1, 19 Dec 2026). -->
        <div class="flex items-end gap-7 border-b border-line">
          <nav v-glide role="tablist" class="flex gap-7">
            <button
              v-for="x in [
                { key: 'automations', label: t('Automations', 'Automatizaciones'), n: viewCounts.automations, tip: t('They start on their own every time something happens: an appointment, a birthday, a lead', 'Se lanzan solas cada vez que pasa algo: una cita, un cumpleaños, un lead') },
                { key: 'sends', label: t('Campaigns', 'Campañas'), n: viewCounts.sends, tip: t('A message sent once to a group: a newsletter, a holiday notice', 'Un mensaje que se manda una sola vez a un grupo: una newsletter, un aviso de vacaciones') },
              ]"
              :key="x.key"
              type="button"
              role="tab"
              :aria-selected="view === x.key"
              :data-tip="x.tip"
              class="-mb-px flex h-11 items-baseline gap-1.5 border-b-2 pt-3 text-[14.5px] outline-none focus-visible:shadow-focus"
              :class="view === x.key ? 'border-brand text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
              :data-test="`view-${x.key}`"
              @click="setView(x.key as View)"
            >{{ x.label }} <span class="tabular-nums text-[12.5px] text-ink-muted">{{ x.n }}</span></button>
          </nav>
          <div class="ml-auto pb-2">
            <NuxtLink
              v-if="view === 'sends'"
              to="/automations/new?kind=broadcast"
              class="inline-flex h-9 items-center gap-2 rounded-ctl bg-brand px-3.5 text-[13.5px] font-medium text-brand-on outline-none hover:bg-brand-hover focus-visible:shadow-focus touch:h-11"
              data-test="new-send"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" class="h-3.5 w-3.5"><path d="M8 3v10M3 8h10" /></svg>
              {{ t('New campaign', 'Nueva campaña') }}
            </NuxtLink>
            <div v-else ref="newRoot" class="relative" @keydown.esc="newOpen = false">
              <button
                type="button"
                aria-haspopup="menu"
                :aria-expanded="newOpen"
                :disabled="!hydrated"
                class="inline-flex h-9 items-center gap-2 rounded-ctl bg-brand px-3.5 text-[13.5px] font-medium text-brand-on outline-none hover:bg-brand-hover focus-visible:shadow-focus touch:h-11"
                data-test="new-automation"
                @click="newOpen = !newOpen"
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" class="h-3.5 w-3.5"><path d="M8 3v10M3 8h10" /></svg>
                {{ t('New automation', 'Nueva automatización') }}
              </button>
              <div v-if="newOpen" role="menu" :aria-label="t('New automation', 'Nueva automatización')" class="absolute right-0 top-[calc(100%+6px)] z-30 w-[300px] rounded-card border border-line bg-surface p-1.5 shadow-popover">
                <button type="button" role="menuitem" class="flex w-full gap-3 rounded-ctl px-3 py-2.5 text-left outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle" data-test="new-blank" @click="newOpen = false; newDialogOpen = true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" class="mt-0.5 h-[17px] w-[17px] shrink-0 text-ink-600"><path d="M12 5v14M5 12h14" /></svg>
                  <span><span class="block text-[14px] text-ink-900">{{ t('From scratch', 'Desde cero') }}</span><span class="mt-0.5 block text-[12.5px] text-ink-muted">{{ t('You set up the steps', 'Montas los pasos tú') }}</span></span>
                </button>
                <button type="button" role="menuitem" class="flex w-full gap-3 rounded-ctl px-3 py-2.5 text-left outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle" data-test="open-templates" @click="pickNew(() => (templatesOpen = true))">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true" class="mt-0.5 h-[17px] w-[17px] shrink-0 text-ink-600"><rect x="4" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" /></svg>
                  <span><span class="block text-[14px] text-ink-900">{{ t('From a template', 'Desde una plantilla') }}</span><span class="mt-0.5 block text-[12.5px] text-ink-muted">{{ t('Reminder, birthday, review…', 'Recordatorio, cumpleaños, reseña…') }}</span></span>
                </button>
                <button v-if="canDraft" type="button" role="menuitem" class="flex w-full gap-3 rounded-ctl px-3 py-2.5 text-left outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle" data-test="open-ai-draft" @click="pickNew(() => (aiOpen = true))">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true" class="mt-0.5 h-[17px] w-[17px] shrink-0 text-ink-600"><path d="M12 3l2.1 5.4L19.5 10.5l-5.4 2.1L12 18l-2.1-5.4L4.5 10.5l5.4-2.1z" /></svg>
                  <span><span class="block text-[14px] text-ink-900">{{ t('With AI', 'Con IA') }}</span><span class="mt-0.5 block text-[12.5px] text-ink-muted">{{ t('Describe it and get the draft', 'La describes y te prepara el borrador') }}</span></span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Old rules whose waits now wait: news once, one line. -->
        <div v-if="delayChanged.length && !bannerHidden" class="mt-5 flex flex-col gap-1.5 text-[13px] text-ink-900" data-test="delay-banner">
          <p class="flex items-start gap-2">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="mt-px shrink-0"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
            <span>
              {{ t(`${delayChanged.length} older automation${delayChanged.length === 1 ? ' had "Wait" steps that were' : 's had "Wait" steps that were'} not honoured:`, `${delayChanged.length} ${delayChanged.length === 1 ? 'automatización antigua tenía' : 'automatizaciones antiguas tenían'} pasos de «Esperar» que no se cumplían:`) }}
              {{ t('everything was sent at once. From now on they really wait.', 'todo se enviaba a la vez. Desde ahora esperan de verdad.') }}
              · <button type="button" class="underline decoration-line-control underline-offset-[3px]" @click="bannerOpen = !bannerOpen">{{ bannerOpen ? t('Hide', 'Ocultar') : t('See which', 'Ver cuáles') }}</button>
              · <button type="button" class="underline decoration-line-control underline-offset-[3px]" @click="hideBanner">{{ t('Dismiss', 'Entendido') }}</button>
            </span>
          </p>
          <ul v-if="bannerOpen" class="flex flex-col gap-1 pl-6">
            <li v-for="r in delayChanged" :key="r.id"><NuxtLink :to="`/automations/${r.id}`" class="underline decoration-line-control underline-offset-[3px]">{{ r.name }}</NuxtLink></li>
          </ul>
        </div>

        <p v-if="!canReadWhatsApp" class="mt-5 text-[13px] text-ink-muted">
          {{ t('WhatsApp figures need Inbox access -- ask an owner to turn it on for your role.', 'Las cifras de WhatsApp necesitan acceso a la Bandeja -- pide a un propietario que lo active para tu rol.') }}
        </p>

        <p v-if="loadError" class="py-8 text-[13px] text-danger-text">{{ loadError }}</p>
        <div v-else-if="loading" class="mt-5 flex animate-pulse flex-col" aria-hidden="true">
          <div v-for="i in 4" :key="i" class="h-[52px] border-b border-line-row" />
        </div>

        <!-- Nothing yet: what it is for, and three to start with
        (canvas row 9, «Lista vacía»). -->
        <section v-else-if="view === 'automations' && viewCounts.automations === 0" class="mx-auto mt-20 w-full max-w-[640px]" data-test="empty">
          <h2 class="text-[20px] font-semibold text-ink-900">{{ t('No automations yet', 'Aún no tienes automatizaciones') }}</h2>
          <p class="mt-1.5 text-[14.5px] leading-relaxed text-ink-600">
            {{ t('They go out by themselves when something happens: an appointment, a birthday, a patient who stops coming. The ones clinics use most:', 'Se envían solas cuando pasa algo: una cita, un cumpleaños, un paciente que deja de venir. Las que más usan las clínicas:') }}
          </p>
          <ul class="mt-5 border-t border-line">
            <li v-for="tpl in suggested" :key="tpl.key" class="flex items-center gap-3 border-b border-line py-3">
              <AutomationsChannelIcon :type="tpl.steps.find((x) => x.type === 'whatsapp_template' || x.type === 'email')?.type ?? 'tag'" />
              <span class="min-w-0 flex-1">
                <span class="block text-[14.5px] text-ink-900">{{ say(t, tpl.name) }}</span>
                <span class="block text-[13px] text-ink-muted">{{ say(t, tpl.description) }}</span>
              </span>
              <UiBtn size="sm" :disabled="!!fromTemplate.creating.value" :data-test="`empty-use-${tpl.key}`" @click="useSuggested(tpl)">{{ fromTemplate.creating.value === tpl.key ? t('Creating…', 'Creando…') : t('Use', 'Usar') }}</UiBtn>
            </li>
          </ul>
          <button type="button" class="mt-4 text-[14px] text-ink-900 underline decoration-line-control underline-offset-[3px]" data-test="empty-templates" @click="templatesOpen = true">{{ t('See all the templates', 'Ver todas las plantillas') }}</button>
        </section>
        <section v-else-if="view === 'sends' && viewCounts.sends === 0" class="mx-auto mt-20 w-full max-w-[640px]" data-test="empty-sends">
          <h2 class="text-[20px] font-semibold text-ink-900">{{ t('No campaigns yet', 'Aún no has enviado ninguna campaña') }}</h2>
          <p class="mt-1.5 text-[14.5px] leading-relaxed text-ink-600">
            {{ t('A campaign is one message sent once to a group of patients: new opening hours, an offer, some news.', 'Una campaña es un mensaje que se envía una vez a un grupo de pacientes: un cambio de horario, una oferta, una novedad.') }}
          </p>
          <NuxtLink to="/automations/new?kind=broadcast" class="mt-4 inline-block text-[14px] text-ink-900 underline decoration-line-control underline-offset-[3px]" data-test="empty-new-send">{{ t('New campaign', 'Nueva campaña') }}</NuxtLink>
        </section>

        <template v-else>
          <!-- Search and the funnel; or, with rows ticked, what can be done
          to all of them. -->
          <div v-if="selected.size" role="toolbar" :aria-label="t('Actions for the selected ones', 'Acciones para las seleccionadas')" class="mt-5 flex h-9 items-center gap-4 text-[14px] touch:h-11" data-test="bulk-bar">
            <span class="font-medium text-ink-900" data-test="bulk-count">{{ selected.size === 1 ? t('1 selected', '1 seleccionada') : t(`${selected.size} selected`, `${selected.size} seleccionadas`) }}</span>
            <span aria-hidden="true" class="h-4 w-px bg-line" />
            <button type="button" class="text-ink-900 outline-none hover:underline focus-visible:shadow-focus disabled:opacity-50" :disabled="bulkBusy" data-test="bulk-activate" @click="bulkEnable(true)">{{ t('Switch on', 'Activar') }}</button>
            <span aria-hidden="true" class="h-4 w-px bg-line" />
            <button type="button" class="text-ink-900 outline-none hover:underline focus-visible:shadow-focus disabled:opacity-50" :disabled="bulkBusy" data-test="bulk-pause" @click="bulkEnable(false)">{{ t('Pause', 'Pausar') }}</button>
            <span aria-hidden="true" class="h-4 w-px bg-line" />
            <button type="button" class="text-danger-text outline-none hover:underline focus-visible:shadow-focus disabled:opacity-50" :disabled="bulkBusy" data-test="bulk-delete" @click="bulkDelete">{{ t('Delete…', 'Eliminar…') }}</button>
            <button type="button" class="ml-auto text-ink-muted outline-none hover:text-ink-900 focus-visible:shadow-focus" data-test="bulk-clear" @click="selected = new Set()">{{ t('Cancel', 'Cancelar') }}</button>
          </div>
          <div v-else class="mt-5 flex flex-wrap items-center gap-2">
            <label class="relative block w-full sm:w-[300px]">
              <span class="sr-only">{{ view === 'sends' ? t('Search campaigns', 'Buscar campaña') : t('Search automations', 'Buscar automatización') }}</span>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"><circle cx="6" cy="6" r="4.2" /><path d="M9.2 9.2L12 12" /></svg>
              <input v-model="search" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" :placeholder="view === 'sends' ? t('Search campaigns', 'Buscar campaña') : t('Search automations', 'Buscar automatización')" class="h-9 w-full rounded-ctl border border-line-control bg-surface pl-[34px] pr-3 text-[13.5px] text-ink-900 focus:border-ink-500 focus:outline-none touch:h-11" data-test="search" />
            </label>
            <AutomationsListFilter v-model:status="filter" v-model:audience="audience" v-model:channels="channelFilter" :counts="counts" :match-count="visible.length" :campaigns="view === 'sends'" />
            <span v-for="f in appliedFilters" :key="f.key" class="ml-1 inline-flex items-center gap-1 text-[13.5px] text-ink-muted" :data-test="`applied-${f.key}`">
              {{ f.label }}
              <button type="button" :aria-label="`${t('Remove filter', 'Quitar filtro')}: ${f.label}`" class="flex h-5 w-5 items-center justify-center rounded-full outline-none hover:text-ink-900 focus-visible:shadow-focus touch:h-8 touch:w-8" @click="f.clear()">
                <svg viewBox="0 0 10 10" aria-hidden="true" class="h-2.5 w-2.5"><path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
              </button>
            </span>
          </div>

          <p v-if="visible.length === 0" class="py-8 text-[13.5px] text-ink-muted">{{ view === 'sends' ? t('No campaign matches.', 'Ninguna campaña coincide.') : t('No automation matches.', 'Ninguna automatización coincide.') }}</p>

          <!-- Scrolls sideways on a phone only: anywhere wider, a scrolling
          box would clip the last rows' «···» menus. -->
          <div v-else class="mt-3 max-md:overflow-x-auto">
            <table class="w-full min-w-[660px] border-collapse text-[14.5px]">
              <thead>
                <tr class="border-b border-line text-left text-[12.5px] text-ink-muted">
                  <th scope="col" class="w-[40px] p-0 font-normal">
                    <label class="flex h-9 w-9 cursor-pointer items-center touch:h-11 touch:w-11">
                      <input type="checkbox" class="h-4 w-4 cursor-pointer accent-ink-900" :checked="allSelected" :indeterminate="selected.size > 0 && !allSelected" :aria-label="t('Select all', 'Seleccionar todas')" data-test="select-all" @change="toggleAll" />
                    </label>
                  </th>
                  <th scope="col" class="py-2 pr-4 font-normal">{{ view === 'sends' ? t('Campaign', 'Campaña') : t('Automation', 'Automatización') }}</th>
                  <th scope="col" class="w-[120px] py-2 pr-4 font-normal">{{ t('Channels', 'Canales') }}</th>
                  <th scope="col" class="w-[130px] py-2 pr-5 text-right font-normal">{{ view === 'sends' ? t('Sent', 'Enviados') : t('Last 30 days', 'Últimos 30 días') }}</th>
                  <th scope="col" class="w-[150px] py-2 pr-2 font-normal">{{ t('Status', 'Estado') }}</th>
                  <th scope="col" class="w-[44px] p-0"><span class="sr-only">{{ t('More actions', 'Más acciones') }}</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in visible" :key="r.id" class="border-b border-line-row align-top" :class="selected.has(r.id) ? 'bg-surface-subtle' : ''" :data-test="`rule-${r.id}`">
                  <td class="p-0">
                    <label class="flex h-[50px] w-9 cursor-pointer items-center touch:w-11">
                      <input type="checkbox" class="h-4 w-4 cursor-pointer accent-ink-900" :checked="selected.has(r.id)" :aria-label="t(`Select ${r.name}`, `Seleccionar ${r.name}`)" data-test="rule-select" @change="toggleRow(r.id)" />
                    </label>
                  </td>
                  <!-- What starts it is said on hover (and to a screen
                  reader), not in a column of its own. -->
                  <td class="py-3.5 pr-4">
                    <NuxtLink :to="`/automations/${r.id}`" class="text-ink-900 decoration-line-control underline-offset-[3px] hover:underline" :data-tip="whenText(r)" data-test="rule-link">{{ r.name }}</NuxtLink>
                    <span class="sr-only" data-test="rule-when"> · {{ whenText(r) }}</span>
                    <span v-if="r.dry_run" class="mt-0.5 block text-[12.5px] text-ink-muted" data-test="badge-test">{{ t('Test mode', 'Modo prueba') }}</span>
                  </td>
                  <td class="py-3.5 pr-4">
                    <span class="flex h-[21px] items-center gap-3">
                      <AutomationsChannelIcon v-for="c in channelTypes(r)" :key="c" :type="c" />
                      <span v-if="!channelTypes(r).length" class="text-ink-faint">—</span>
                    </span>
                  </td>
                  <!-- Who went in over 30 days, and what came of it (read,
                  opened, booked) -- or, in red, how many failed. -->
                  <td class="py-3.5 pr-5 text-right" data-test="rule-stats">
                    <span class="tabular-nums text-ink-900" data-test="stat-entered">{{ stats[r.id]?.entered ?? 0 }}</span>
                    <NuxtLink
                      v-if="stats[r.id]?.failedRuns"
                      :to="`/automations/${r.id}?tab=history`"
                      class="mt-0.5 block text-[12.5px] text-danger-text hover:underline"
                      :data-tip="t(`${stats[r.id]!.failedRuns} failed in 30 days. See them in History`, `${stats[r.id]!.failedRuns} con fallo en 30 días. Verlos en Historial`)"
                      data-test="stat-failed"
                    >{{ t(`${stats[r.id]!.failedRuns} failed`, `${stats[r.id]!.failedRuns} con fallo`) }}</NuxtLink>
                    <span v-else-if="third(r).label" class="mt-0.5 block text-[12.5px] text-ink-muted"><span class="tabular-nums" data-test="stat-third">{{ third(r).value }}</span> {{ third(r).label }}</span>
                  </td>
                  <!-- Active in black, paused in grey; a warning when it
                  cannot be switched on yet, the reason on hover. -->
                  <td class="py-3.5 pr-2">
                    <span class="flex h-[21px] items-center gap-2" data-test="rule-status" :data-active="isActive(r)">
                      <span aria-hidden="true" class="h-[7px] w-[7px] shrink-0 rounded-full border-[1.5px]" :class="isActive(r) ? 'border-ink-900 bg-ink-900' : 'border-ink-faint bg-transparent'" />
                      <span v-if="sendStatus(r) && !lockedLead(r)" :class="isActive(r) ? 'text-ink-900' : 'text-ink-muted'" :data-test="`send-status-${sendStatus(r)!.state}`">{{ statusWord(r) }}</span>
                      <span v-else :class="isActive(r) ? 'text-ink-900' : 'text-ink-muted'" data-test="enabled-label">{{ statusWord(r) }}</span>
                      <span v-if="blockedReason(r) && !lockedLead(r)" class="inline-flex text-ink-700" :data-tip="`${t('Cannot be switched on yet:', 'Aún no se puede activar:')} ${blockedReason(r)}`" data-test="rule-blocked">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01" /></svg>
                        <span class="sr-only">{{ t('Cannot be switched on yet:', 'Aún no se puede activar:') }} {{ blockedReason(r) }}</span>
                      </span>
                    </span>
                  </td>
                  <td class="py-2.5 pr-0 text-right">
                    <UiMenu :name="r.name" :cy="`rule-menu-${r.id}`">
                      <UiMenuItem v-if="isActive(r)" data-test="rule-toggle" @select="toggle(r)">{{ t('Pause', 'Pausar') }}</UiMenuItem>
                      <UiMenuItem v-else data-test="rule-toggle" :disabled="!!blockedReason(r) || !!toggling" :note="blockedReason(r) || undefined" @select="toggle(r)">{{ t('Switch on', 'Activar') }}</UiMenuItem>
                      <UiMenuItem data-test="rule-open" @select="router.push(`/automations/${r.id}`)">{{ t('Open and edit', 'Abrir y editar') }}</UiMenuItem>
                      <UiMenuItem data-test="rule-duplicate" :disabled="!!duplicating" @select="duplicate(r)">{{ duplicating === r.id ? t('Duplicating…', 'Duplicando…') : t('Duplicate', 'Duplicar') }}</UiMenuItem>
                      <div class="my-1 h-px bg-line-divider" />
                      <UiMenuItem danger data-test="rule-delete" @select="deleteFor = r">{{ t('Delete…', 'Eliminar…') }}</UiMenuItem>
                    </UiMenu>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>
    </div>

    <AutomationsAiDraftDialog v-if="aiOpen" @cancel="aiOpen = false" />
    <AutomationsNewDialog v-if="newDialogOpen" @close="newDialogOpen = false" />
    <AutomationsTemplatesDialog v-if="templatesOpen" :existing-names="rules.map((r) => r.name)" :has-growth="hasGrowth" @close="templatesOpen = false" @created="onCreated" />
    <AutomationsDeleteDialog
      v-if="deleteFor"
      :rule-id="deleteFor.id"
      :name="deleteFor.name"
      :inside="deleteFor.usesRuns ? (stats[deleteFor.id]?.inside ?? 0) : 0"
      :enabled="deleteFor.enabled"
      @deleted="onDeleted"
      @cancel="deleteFor = null"
      @pause="pauseInstead"
    />
    <AutomationsProblemsDialog
      v-if="problems"
      :problems="problems.list"
      :draft-label="t('Open it', 'Abrirla')"
      @draft="router.push(`/automations/${problems.ruleId}`)"
      @review="problems = null"
      @goto="(id) => router.push(`/automations/${problems!.ruleId}${id ? `?step=${id}` : ''}`)"
    />
    <AutomationsActivateDialog
      v-if="activateFor"
      :name="activateFor.name"
      :trigger="activateFor.trigger"
      :filters="activateFor.filters"
      :lookup="lookup"
      :is-marketing="activateFor.is_marketing"
      :dry-run="activateFor.dry_run"
      :inside="activateFor.usesRuns ? (stats[activateFor.id]?.inside ?? 0) : 0"
      :rule-id="activateFor.id"
      @confirm="confirmActivate"
      @cancel="activateFor = null"
    />
    <AutomationsSegmentActivateDialog
      v-if="segmentFor"
      :filters="segmentFor.segment?.filters ?? {}"
      :named="segmentFor.segment"
      :is-marketing="segmentFor.is_marketing"
      :schedule="segmentFor.segment?.schedule"
      :daily-limit="segmentFor.segment?.daily_limit ?? null"
      :rule-id="segmentFor.id"
      entry-mode="once_ever"
      :busy="!!toggling"
      @activate="activateSegment"
      @cancel="segmentFor = null"
    />
  </div>
</template>
