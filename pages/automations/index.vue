<script setup lang="ts">
import { isLeadAtom, type TriggerAtom } from '~/utils/automationTrigger'
import { atomTitle } from '~/utils/automationTriggerText'
import { isBroadcastRule } from '~/composables/useAutomationBuilder'
import { emptyLookup, filtersText, triggerDetail, type NameLookup } from '~/utils/automationDescribe'
import type { Problem } from '~/utils/automationTree'
import { serverMessage } from '~/utils/serverMessage'
import { normalizeSearchTerm } from '~/utils/searchText'
import { oneOffSendLabel, oneOffSendStatus } from '~/utils/oneOffSendStatus'

// Automations: every message and task that goes out on its own -- after an
// appointment, on a birthday, to a group of patients, to a new lead. Replaces
// Campaigns and Growth > Automations: this list is what Campaigns was, and
// each row opens the builder.

useHead({ title: 'Automations' })

const t = useT()
const route = useRoute()
const router = useRouter()
const supabase = useSupabaseClient()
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
    supabase.from('team_members').select('id, full_name, is_practitioner').is('deleted_at', null),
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
// Status as pills (one group, the rules' limit), who it is for as a
// dropdown beside them.
type Filter = 'all' | 'active' | 'paused' | 'failed'
type Audience = '' | 'patients' | 'leads'
const filter = ref<Filter>('all')
const audience = ref<Audience>('')
const search = ref('')
const lockedLead = (r: Row) => isLeadAtom(r.trigger) && !hasGrowth.value
const isActive = (r: Row) => r.enabled && !lockedLead(r)
// Counted within the open tab, as the list below is.
const counts = computed(() => {
  const here = rules.value.filter(inView)
  return {
    active: here.filter(isActive).length,
    paused: here.filter((r) => !isActive(r)).length,
    failed: here.filter((r) => (stats.value[r.id]?.failedRuns ?? 0) > 0).length,
  }
})
const FILTERS = computed<{ key: Filter; label: string; n?: number }[]>(() => [
  { key: 'all', label: t('All', 'Todas') },
  { key: 'active', label: t('Active', 'Activas'), n: counts.value.active },
  { key: 'paused', label: t('Paused', 'Pausadas'), n: counts.value.paused },
  { key: 'failed', label: t('With failures', 'Con fallos'), n: counts.value.failed },
])
const AUDIENCES = computed(() => [
  { value: '', label: t('Patients and leads', 'Pacientes y leads') },
  { value: 'patients', label: t('Patients', 'Pacientes') },
  { value: 'leads', label: t('Leads', 'Leads') },
])
const visible = computed(() => {
  const q = normalizeSearchTerm(search.value.trim())
  return rules.value.filter((r) => {
    if (!inView(r)) return false
    if (filter.value === 'active' && !isActive(r)) return false
    if (filter.value === 'paused' && isActive(r)) return false
    if (audience.value === 'patients' && isLeadAtom(r.trigger)) return false
    if (audience.value === 'leads' && !isLeadAtom(r.trigger)) return false
    if (filter.value === 'failed' && !(stats.value[r.id]?.failedRuns ?? 0)) return false
    if (q && !normalizeSearchTerm(`${r.name} ${atomTitle(t, r.trigger, r.filters)}`).includes(q)) return false
    return true
  })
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
const TYPE_BADGE: Record<string, [string, string]> = {
  whatsapp_template: ['WhatsApp', 'WhatsApp'],
  email: ['Email', 'Email'],
  notify: ['Notification', 'Aviso'],
  webhook: ['Webhook', 'Webhook'],
  tag: ['Tag', 'Etiqueta'],
}
/** "Por": the channels its steps send on, as words. */
function channels(r: Row) {
  const list = [...new Set(r.stepTypes.filter((s) => TYPE_BADGE[s]).map((s) => t(TYPE_BADGE[s]![0], TYPE_BADGE[s]![1])))]
  return list.length ? list.join(', ') : '—'
}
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

// The header's icon buttons, named on hover (plugins/tooltip.client.ts).
const iconBtn = 'flex h-9 w-9 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus disabled:opacity-50 touch:h-11 touch:w-11'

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

    <div class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-3 sm:px-6 lg:px-10 lg:pt-7">
      <div class="mx-auto flex max-w-[1160px] flex-col gap-[18px]">
        <!-- Tabs, then the page's actions as icons at the end of the row
        (canvas MxDXfys64T6RGM8rmFAVMe). Each tab says on hover what it holds:
        "Envíos" read as a log of what was sent. -->
        <div class="flex items-center gap-[22px] border-b border-line">
          <nav role="tablist" class="flex gap-[22px]">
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
              class="-mb-px h-9 border-b-2 px-0.5 text-[13.5px] touch:h-11"
              :class="view === x.key ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent font-normal text-ink-muted hover:text-ink-900'"
              :data-test="`view-${x.key}`"
              @click="setView(x.key as View)"
            >{{ x.label }} <span class="tabular-nums text-[12px] font-normal text-ink-muted">{{ x.n }}</span></button>
          </nav>
          <div class="ml-auto flex items-center gap-0.5 pb-1">
            <button type="button" :class="iconBtn" :aria-label="t('Start from a template', 'Empezar desde una plantilla')" :data-tip="t('Start from a template', 'Empezar desde una plantilla')" data-test="open-templates" @click="templatesOpen = true">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" /></svg>
            </button>
            <button v-if="view !== 'sends' && canDraft" type="button" :class="iconBtn" :disabled="!hydrated" :aria-label="t('Create with AI', 'Crear con IA')" :data-tip="t('Create with AI', 'Crear con IA')" data-test="open-ai-draft" @click="aiOpen = true">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4"><path d="M8 2l1.4 3.6L13 7l-3.6 1.4L8 12l-1.4-3.6L3 7l3.6-1.4z" /></svg>
            </button>
            <NuxtLink v-if="view === 'sends'" to="/automations/new?kind=broadcast" :class="iconBtn" :aria-label="t('New campaign', 'Nueva campaña')" :data-tip="t('New campaign', 'Nueva campaña')" data-test="new-send">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" class="h-4 w-4"><path d="M8 3v10M3 8h10" /></svg>
            </NuxtLink>
            <NuxtLink v-else to="/automations/new" :class="iconBtn" :aria-label="t('New automation', 'Nueva automatización')" :data-tip="t('New automation', 'Nueva automatización')" data-test="new-automation">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" class="h-4 w-4"><path d="M8 3v10M3 8h10" /></svg>
            </NuxtLink>
          </div>
        </div>

        <!-- Old rules whose waits now wait: news once, one line. -->
        <div v-if="delayChanged.length && !bannerHidden" class="flex flex-col gap-1.5 text-[13px] text-ink-900" data-test="delay-banner">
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

        <p v-if="!canReadWhatsApp" class="text-[13px] text-ink-muted">
          {{ t('WhatsApp figures need Inbox access -- ask an owner to turn it on for your role.', 'Las cifras de WhatsApp necesitan acceso a la Bandeja -- pide a un propietario que lo active para tu rol.') }}
        </p>

        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label class="relative block w-full sm:w-60">
            <span class="sr-only">{{ t('Search automations', 'Buscar automatización') }}</span>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"><circle cx="6" cy="6" r="4.2" /><path d="M9.2 9.2L12 12" /></svg>
            <input v-model="search" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" :placeholder="t('Search automations', 'Buscar automatización')" class="h-9 w-full rounded-ctl border border-line-control bg-surface pl-[34px] pr-3 text-[13px] text-ink-900 focus:border-ink-500 focus:outline-none touch:h-11" data-test="search" />
          </label>
          <div role="group" :aria-label="t('Status', 'Estado')" class="flex flex-wrap gap-0.5">
            <button
              v-for="f in FILTERS"
              :key="f.key"
              type="button"
              class="flex h-[30px] items-center gap-1.5 rounded-pill px-3 text-[13px] touch:h-11"
              :class="filter === f.key ? 'bg-chip-bg2 font-medium text-ink-900' : 'font-normal text-ink-600 hover:text-ink-900'"
              :aria-pressed="filter === f.key"
              :data-test="`filter-${f.key}`"
              @click="filter = f.key"
            >{{ f.label }}<span v-if="f.n !== undefined" class="tabular-nums text-[12px] font-normal text-ink-muted">{{ f.n }}</span></button>
          </div>
          <UiPlainSelect v-model="audience" class="sm:ml-auto" :label="t('Who it is for', 'Para quién')" :options="AUDIENCES" data-test="filter-audience" />
        </div>

        <p v-if="loadError" class="py-8 text-[13px] text-danger-text">{{ loadError }}</p>
        <div v-else-if="loading" class="flex animate-pulse flex-col" aria-hidden="true">
          <div v-for="i in 4" :key="i" class="h-[46px] border-b border-line-row" />
        </div>
        <p v-else-if="rules.length === 0 && view === 'automations'" class="text-[13px] text-ink-muted" data-test="empty">
          {{ t('No automations yet.', 'Aún no hay automatizaciones.') }}
          <button type="button" class="text-ink-900 underline decoration-line-control underline-offset-[3px]" data-test="empty-templates" @click="templatesOpen = true">{{ t('Start from a template', 'Empezar desde una plantilla') }}</button>
        </p>
        <p v-else-if="view === 'sends' && viewCounts.sends === 0" class="text-[13px] text-ink-muted" data-test="empty-sends">
          {{ t('No campaigns yet: one message to a list or segment, at a time you choose.', 'Aún no hay campañas: un mensaje a una lista o un segmento, cuando elijas.') }}
          <NuxtLink to="/automations/new?kind=broadcast" class="text-ink-900 underline decoration-line-control underline-offset-[3px]" data-test="empty-new-send">{{ t('New campaign', 'Nueva campaña') }}</NuxtLink>
        </p>
        <p v-else-if="visible.length === 0" class="text-[13px] text-ink-muted">{{ t('No automation matches.', 'Ninguna automatización coincide.') }}</p>

        <div v-else class="overflow-x-auto">
          <table class="w-full min-w-[720px] border-collapse text-[13px]">
            <thead>
              <tr class="border-b border-line text-left text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">
                <th scope="col" class="px-2.5 pb-2 pl-0 font-medium">{{ view === 'sends' ? t('Campaign', 'Campaña') : t('Automation', 'Automatización') }}</th>
                <th scope="col" class="w-[250px] px-2.5 pb-2 font-medium">{{ t('When', 'Cuándo') }}</th>
                <th scope="col" class="w-[120px] px-2.5 pb-2 font-medium">{{ t('By', 'Por') }}</th>
                <th scope="col" class="w-[150px] px-2.5 pb-2 text-right font-medium">{{ t('Last 30 days', 'Últimos 30 días') }}</th>
                <th scope="col" class="w-[170px] px-2.5 pb-2 font-medium">{{ t('Status', 'Estado') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in visible" :key="r.id" class="border-b border-line-row align-top" :data-test="`rule-${r.id}`">
                <td class="py-2.5 pl-0 pr-2.5">
                  <NuxtLink :to="`/automations/${r.id}`" class="text-[13.5px] text-ink-900 hover:underline" data-test="rule-link">{{ r.name }}</NuxtLink>
                </td>
                <td class="px-2.5 py-2.5 text-ink-700">{{ whenText(r) }}</td>
                <td class="px-2.5 py-2.5 text-ink-700">{{ channels(r) }}</td>
                <!-- Who went in over 30 days, and what came of it (read,
                opened, booked): one figure and its grey caption. -->
                <td class="px-2.5 py-2.5 text-right" data-test="rule-stats">
                  <span class="tabular-nums text-ink-900" data-test="stat-entered">{{ stats[r.id]?.entered ?? 0 }}</span>
                  <span v-if="stats[r.id]?.failedRuns" class="block text-[12px] text-ink-muted">{{ t(`${stats[r.id]!.failedRuns} failed`, `${stats[r.id]!.failedRuns} con fallo`) }}</span>
                  <span v-else-if="third(r).label" class="block text-[12px] text-ink-muted"><span class="tabular-nums" data-test="stat-third">{{ third(r).value }}</span> {{ third(r).label }}</span>
                </td>
                <!-- The status is the switch: dot + word, pressed to pause or
                switch on (what pressing does is said on hover). -->
                <td class="px-2.5 py-2.5">
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="isActive(r)"
                    :aria-busy="toggling === r.id || undefined"
                    :disabled="!!blockedReason(r)"
                    :title="blockedReason(r) || (isActive(r) ? t('Click to pause it', 'Pulsa para pausarla') : t('Click to switch it on', 'Pulsa para activarla'))"
                    class="inline-flex items-center gap-2 rounded-ctlSm text-left outline-none focus-visible:shadow-focus disabled:cursor-not-allowed"
                    :class="[isActive(r) ? 'text-ink-900' : 'text-ink-muted', toggling === r.id ? 'cursor-progress' : '']"
                    data-test="rule-toggle"
                    @click="toggle(r)"
                  >
                    <span aria-hidden="true" class="h-[7px] w-[7px] shrink-0 rounded-full border-[1.5px]" :class="isActive(r) ? 'border-ink-900 bg-ink-900' : 'border-ink-faint bg-transparent'" />
                    <span v-if="sendStatus(r) && !lockedLead(r)" :data-test="`send-status-${sendStatus(r)!.state}`">{{ statusWord(r) }}</span>
                    <span v-else data-test="enabled-label">{{ statusWord(r) }}</span>
                  </button>
                  <span v-if="r.dry_run" class="block pl-[15px] text-[12px] text-ink-muted" data-test="badge-test">{{ t('Test mode', 'Modo prueba') }}</span>
                  <span v-if="blockedReason(r) && !lockedLead(r)" class="block pl-[15px] text-[12px] text-ink-muted" data-test="rule-blocked">{{ t('Cannot be switched on yet:', 'Aún no se puede activar:') }} {{ blockedReason(r) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <AutomationsAiDraftDialog v-if="aiOpen" @cancel="aiOpen = false" />
    <AutomationsTemplatesDialog v-if="templatesOpen" :existing-names="rules.map((r) => r.name)" :has-growth="hasGrowth" @close="templatesOpen = false" @created="onCreated" />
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
