import type { ReceptionistActivity } from '~/utils/receptionistActivity'
import type { AutoSaveOutcome } from '~/composables/useAutoSave'
import { cleanSheet, type KnowledgeSheet } from '~/utils/receptionistKnowledge'

// The AI receptionist's configuration, read from the database, and what it
// has done this month (utils/receptionistActivity.ts), which the same
// request carries.

export interface KnowledgeCard {
  id: string
  title: string
  lines: string[]
  footnote?: string
}

export interface EscalationRule {
  rule: string
  action: string
}

export interface ReceptionistConfig {
  enabled: boolean
  personaName: string
  languages: string[]
  tone: string
  neverSays: string
  /** The sheet rendered as cards: what the prompt reads. Written by the server from the sheet. */
  knowledge: KnowledgeCard[]
  /** "Lo que sabe" by sections (utils/receptionistKnowledge.ts). Read from the old cards until saved. */
  knowledgeSheet: KnowledgeSheet
  /** Whether the sheet has been saved at least once; false while it is still read from old cards. */
  knowledgeSheetSaved?: boolean
  qualificationQuestions: string[]
  /** True: someone new is greeted and asked them before any price or time. */
  questionsFirst: boolean
  escalationRules: EscalationRule[]
  bookingWindowDays: number
  minimumNoticeMinutes: number
  slotsPerReply: number
  bookableAppointmentTypeIds: string[]
  /** The clinics whose visits it arranges; empty for every clinic. */
  clinicIds: string[]
  afterHours: boolean
  missedCallTextBack: boolean
  answerDuringHours: boolean
  /** False: it answers leads only; patients' messages are left to the team. */
  answersPatients: boolean
  /** True: on its own it answers only leads that came from an ad. */
  adLeadsOnly: boolean
  noReplyPhrases: string[]
  /** Replies a month after which it writes no more; null for no ceiling. */
  monthlyReplyLimit: number | null
  /** Offered to a patient back after a long break with no bono; null for none. */
  reactivationAppointmentTypeId: string | null
  /** When the settings last changed, sent back with a save so one from a stale screen is refused. */
  updatedAt?: string | null
}

export type ChannelStatus = 'connected' | 'not_set_up' | 'not_built'

export interface ReceptionistChannel {
  /** Stable across renaming and translation, so tests can name one row. */
  key: string
  name: string
  status: ChannelStatus
  statusLabel: string
}

/** An appointment type as the receptionist screen lists it. */
export interface ReceptionistType {
  id: string
  name: string
  durationMinutes: number
  /** appointment_types.stage: what tells the receptionist a first visit from the rest. */
  stage?: string | null
  /** appointment_types.default_price_cents: the price the receptionist quotes. */
  priceCents?: number | null
}

interface TypeChoices {
  /** The clinic's active types, in its own order. What the editor lists. */
  appointmentTypes: ReceptionistType[]
  /** What the prompt is given now -- computed server-side, archived excluded. */
  offeredTypes: ReceptionistType[]
}

/** Why the account has the receptionist -- the Subscription page's reading. */
export type ReceptionistIncludedBy = 'comped' | 'trial' | 'growth' | 'addon' | null

interface ConfigResponse extends TypeChoices {
  config: ReceptionistConfig
  /** The account's open clinics. */
  clinics?: { id: string; name: string }[]
  channels: ReceptionistChannel[]
  testModelAvailable: boolean
  repliesThisMonth: number
  /** A trial that has bought nothing: replies used of the trial's allowance. */
  trialAllowance?: { used: number; limit: number } | null
  includedBy?: ReceptionistIncludedBy
  activity?: ReceptionistActivity
}

export function useGrowthReceptionist() {
  const config = ref<ReceptionistConfig | null>(null)
  const channels = ref<ReceptionistChannel[]>([])
  const clinics = ref<{ id: string; name: string }[]>([])
  const testModelAvailable = ref(false)
  const repliesThisMonth = ref(0)
  const trialAllowance = ref<{ used: number; limit: number } | null>(null)
  const includedBy = ref<ReceptionistIncludedBy>(null)
  const activity = ref<ReceptionistActivity | null>(null)
  const appointmentTypes = ref<ReceptionistType[]>([])
  const offeredTypes = ref<ReceptionistType[]>([])
  const loading = ref(true)
  const saving = ref(false)
  const error = ref<string | null>(null)
  // The server's 402: this subscription does not include the receptionist.
  // Not an error to show -- the page shows what it would take to get it. The
  // page already asks the account store first, but the store can say yes
  // where the server says no (the ?growth=1 preview flag, a plan changed in
  // another tab), and that used to surface as "Could not load the
  // receptionist settings".
  const notIncluded = ref(false)
  const { showToast } = useToast()
  const t = useT()

  async function load() {
    try {
      const data = await useStaffFetch<ConfigResponse>('/api/growth/receptionist/config')
      config.value = data.config
      appointmentTypes.value = data.appointmentTypes
      offeredTypes.value = data.offeredTypes
      channels.value = data.channels
      clinics.value = data.clinics ?? []
      testModelAvailable.value = data.testModelAvailable
      repliesThisMonth.value = data.repliesThisMonth ?? 0
      trialAllowance.value = data.trialAllowance ?? null
      includedBy.value = data.includedBy ?? null
      activity.value = data.activity ?? null
    } catch (e) {
      const status = (e as { statusCode?: number; status?: number } | null)?.statusCode ?? (e as { status?: number } | null)?.status
      if (status === 402) {
        notIncluded.value = true
        return
      }
      error.value = t('Could not load the receptionist settings.', 'No se ha podido cargar la configuración de la recepcionista.')
    } finally {
      loading.value = false
    }
  }
  onMounted(load)

  // One save at a time, each carrying the updatedAt the one before it
  // returned: two quick edits on this screen must not read as somebody else's.
  let queue: Promise<unknown> = Promise.resolve()
  function save(patch: Partial<ReceptionistConfig>): Promise<boolean> {
    const next = queue.then(() => saveNow(patch))
    queue = next
    return next
  }

  async function saveNow(patch: Partial<ReceptionistConfig>) {
    saving.value = true
    try {
      // The settings as this screen read them: a save over somebody else's
      // newer change is refused rather than writing the old cards back.
      const body = { ...patch, ifUpdatedAt: config.value?.updatedAt ?? null }
      const data = await useStaffFetch<{ config: ReceptionistConfig } & TypeChoices>('/api/growth/receptionist/config', { method: 'PUT', body })
      config.value = data.config
      appointmentTypes.value = data.appointmentTypes
      offeredTypes.value = data.offeredTypes
      showToast(t('Saved.', 'Guardado.'))
      return true
    } catch (e) {
      const stale = (e as { statusCode?: number; status?: number })?.statusCode === 409 || (e as { status?: number })?.status === 409
      showToast(
        stale
          ? t('Someone changed these settings after you opened this page. Reload it to see their changes, then save yours again.', 'Alguien ha cambiado estos ajustes después de que abrieras la página. Recárgala para ver sus cambios y vuelve a guardar los tuyos.')
          : withServerDetail(t('Could not save.', 'No se ha podido guardar.'), e, t('Details:', 'Detalle:')),
        'error',
      )
      return false
    } finally {
      saving.value = false
    }
  }

  function apply(data: { config: ReceptionistConfig } & TypeChoices) {
    config.value = data.config
    appointmentTypes.value = data.appointmentTypes
    offeredTypes.value = data.offeredTypes
  }

  /** The settings as they are stored now, without the page's loading state. */
  async function refresh(): Promise<boolean> {
    try {
      apply(await useStaffFetch<ConfigResponse>('/api/growth/receptionist/config'))
      return true
    } catch {
      showToast(t('Could not load the receptionist settings.', 'No se ha podido cargar la configuración de la recepcionista.'), 'error')
      return false
    }
  }

  // "Lo que sabe", saved as it is written: in the same queue as the rest, but
  // it says how it went to the sheet's own status instead of a toast for
  // every pause in the typing.
  function saveSheet(sheet: KnowledgeSheet): Promise<AutoSaveOutcome> {
    const next = queue.then(() => saveSheetNow(sheet, true))
    queue = next
    return next
  }

  async function saveSheetNow(sheet: KnowledgeSheet, again: boolean): Promise<AutoSaveOutcome> {
    try {
      const body = { knowledgeSheet: sheet, ifUpdatedAt: config.value?.updatedAt ?? null }
      apply(await useStaffFetch<{ config: ReceptionistConfig } & TypeChoices>('/api/growth/receptionist/config', { method: 'PUT', body }))
      return { ok: true }
    } catch (e) {
      const err = e as { statusCode?: number; status?: number; statusMessage?: string } | null
      const status = err?.statusCode ?? err?.status
      if (status === 409) {
        // The version is the whole row's, so a switch somebody flicked is
        // enough to refuse this. Only a change to the sheet itself is a
        // conflict the person has to settle.
        const fresh = await useStaffFetch<ConfigResponse>('/api/growth/receptionist/config').catch(() => null)
        const key = (c: ReceptionistConfig | null) => (c ? JSON.stringify(cleanSheet(c.knowledgeSheet)) : '')
        if (again && fresh && key(fresh.config) === key(config.value)) {
          apply(fresh)
          return saveSheetNow(sheet, false)
        }
        return { ok: false, state: 'conflict', message: t('Not saved: this was changed in another tab or by someone else', 'Sin guardar: esto se ha cambiado en otra pestaña o por otra persona') }
      }
      // No status is a dropped connection. A refusal would be refused again.
      const retry = !status || status >= 500
      return { ok: false, state: 'error', message: retry ? t('check your connection', 'revisa tu conexión') : (err?.statusMessage ?? ''), retry }
    }
  }

  const liveChannelCount = computed(() => channels.value.filter((c) => c.status === 'connected').length)

  return { config, clinics, channels, appointmentTypes, offeredTypes, testModelAvailable, repliesThisMonth, trialAllowance, includedBy, activity, loading, saving, error, notIncluded, save, saveSheet, refresh, reload: load, liveChannelCount }
}
