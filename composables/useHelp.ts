import { HELP_MAX_IMAGE_BYTES, type HelpMessage, type HelpPayload } from '../utils/helpAnswer'
import { helpGuide, helpScreenOf } from '../utils/helpScreens'

// The help assistant: the web's side panel and the app's screen
// (components/help, server/api/help). One state for the whole app, so the
// dot on the button, the panel and the guide on the page agree.
//
// The dot (an answer from the QuiroFlow team) is asked for every minute while
// the page is in front: one count, of this person's own threads.

export interface HelpListRow {
  id?: string
  threadId?: string
  title: string
  at: string
  by?: string | null
  answered: boolean
  unread: boolean
}
export interface HelpImageDraft {
  base64: string
  url: string
}
interface HelpChat {
  id: string | null
  /** The thread with the QuiroFlow team, once passed to them. */
  threadId: string | null
  handedOverAt: string | null
  messages: HelpMessage[]
}
const NEW_CHAT = (): HelpChat => ({ id: null, threadId: null, handedOverAt: null, messages: [] })

let started = false
let opening = 0

export function useHelp() {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const authedFetch = useAuthedFetch()
  const { showToast } = useToast()
  const { preference: lang } = useLang()
  const t = useT()

  const open = useState<boolean>('help-open', () => false)
  const view = useState<'chat' | 'list'>('help-view', () => 'chat')
  const chat = useState<HelpChat>('help-chat', NEW_CHAT)
  const loading = useState<boolean>('help-loading', () => false)
  /** Waiting for an answer, or for a message to go out. */
  const busy = useState<'asking' | 'sending' | null>('help-busy', () => null)
  const own = useState<HelpListRow[] | null>('help-own', () => null)
  const clinic = useState<HelpListRow[]>('help-clinic', () => [])
  const listFailed = useState<boolean>('help-list-failed', () => false)
  const unread = useState<boolean>('help-unread', () => false)
  /** "Hablar con el equipo": what is written next goes to them, after being shown once. */
  const forTeam = useState<boolean>('help-for-team', () => false)
  /** The message about to be passed on, on its card. */
  const draft = useState<{ message: string; image: HelpImageDraft | null } | null>('help-draft', () => null)
  /** Where the person was when they asked: the screen beside the panel. */
  const from = useState<string>('help-from', () => '')
  /** What the page is being pointed at, and what has been done of it. */
  const guide = useState<{ messageId: string; key: string; step: number; done: boolean } | null>('help-guide', () => null)

  const me = computed(() => store.teamMember?.id ?? '')

  async function countUnread() {
    if (!me.value) return
    const forMember = me.value
    const { count, error } = await supabase.from('support_conversations').select('id', { count: 'exact', head: true }).eq('opened_by_team_member_id', forMember).eq('clinic_unread', true)
    if (!error && forMember === me.value) unread.value = !!count
  }

  async function loadList() {
    try {
      const r = await authedFetch<{ own: HelpListRow[]; clinic: HelpListRow[] }>('/api/help/conversations')
      own.value = r.own
      clinic.value = r.clinic
      listFailed.value = false
    } catch {
      listFailed.value = true
    }
  }

  function fresh() {
    opening++
    chat.value = NEW_CHAT()
    view.value = 'chat'
    draft.value = null
    forTeam.value = false
    guide.value = null
    loading.value = false
  }

  async function openConversation(row: { id?: string; threadId?: string }) {
    fresh()
    const mine = opening
    loading.value = true
    try {
      const r = await authedFetch<HelpChat>('/api/help/conversations/one', { query: row.id ? { id: row.id } : { thread: row.threadId } })
      if (mine !== opening) return
      chat.value = { id: r.id, threadId: r.threadId, handedOverAt: r.handedOverAt, messages: r.messages }
      if (r.threadId) void countUnread()
    } catch {
      if (mine !== opening) return
      showToast(t('That conversation could not be opened.', 'No se ha podido abrir esa conversación.'), 'error')
    } finally {
      if (mine === opening) loading.value = false
    }
  }

  /** The thread with the team, again: an answer may have arrived while it is on screen. */
  async function refreshChat() {
    const c = chat.value
    if (!c.threadId || busy.value || loading.value) return
    const mine = opening
    try {
      const r = await authedFetch<HelpChat>('/api/help/conversations/one', { query: c.id ? { id: c.id } : { thread: c.threadId } })
      if (mine === opening && !busy.value) {
        // Signed links differ on every read: the pictures on screen keep theirs.
        const had = new Map(chat.value.messages.map((m) => [m.id, m.imageUrl]))
        chat.value = { ...chat.value, messages: r.messages.map((m) => ({ ...m, imageUrl: had.get(m.id) ?? m.imageUrl })) }
      }
      void countUnread()
    } catch {
      // The next minute tries again.
    }
  }

  /** False when it did not go out, so what was written stays in the box. */
  async function ask(question: string, image: HelpImageDraft | null = null): Promise<boolean> {
    if (busy.value) return false
    guide.value = null
    draft.value = null
    if (chat.value.threadId) return sendToTeam(question, image)
    if (forTeam.value) {
      draft.value = { message: question, image }
      return true
    }
    busy.value = 'asking'
    const mine = opening
    const waiting: HelpMessage = { id: `waiting-${Date.now()}`, from: 'me', body: question, at: new Date().toISOString(), imageUrl: image?.url ?? null }
    chat.value = { ...chat.value, messages: [...chat.value.messages, waiting] }
    try {
      const r = await authedFetch<{ conversationId: string; question: HelpMessage; answer: HelpMessage }>('/api/help/ask', {
        method: 'POST',
        body: { conversationId: chat.value.id ?? undefined, question, language: lang.value, screen: from.value, clinicId: store.currentClinicId ?? undefined, image: image?.base64 },
      })
      if (mine !== opening) return true
      chat.value = { ...chat.value, id: r.conversationId, messages: [...chat.value.messages.filter((m) => m.id !== waiting.id), { ...r.question, imageUrl: image?.url ?? null }, r.answer] }
      if (r.answer.payload?.outcome === 'person') draft.value = { message: r.answer.payload.teamMessage || question, image: null }
      return true
    } catch {
      if (mine === opening) chat.value = { ...chat.value, messages: chat.value.messages.filter((m) => m.id !== waiting.id) }
      showToast(t('Your question did not go through. Try again.', 'Tu pregunta no ha salido. Vuelve a intentarlo.'), 'error')
      return false
    } finally {
      busy.value = null
    }
  }

  async function sendToTeam(message: string, image: HelpImageDraft | null = null): Promise<boolean> {
    if (busy.value) return false
    busy.value = 'sending'
    const mine = opening
    try {
      const r = await authedFetch<{ conversationId: string | null; threadId: string; handedOverAt: string | null; message: HelpMessage }>('/api/help/team', {
        method: 'POST',
        body: { conversationId: chat.value.id ?? undefined, threadId: chat.value.id ? undefined : (chat.value.threadId ?? undefined), message, screen: from.value, image: image?.base64 },
      })
      if (mine !== opening) return true
      chat.value = { id: r.conversationId ?? chat.value.id, threadId: r.threadId, handedOverAt: chat.value.handedOverAt ?? r.handedOverAt, messages: [...chat.value.messages, { ...r.message, imageUrl: image?.url ?? null }] }
      draft.value = null
      forTeam.value = false
      return true
    } catch {
      showToast(t('Your message did not go through. Try again.', 'Tu mensaje no ha salido. Vuelve a intentarlo.'), 'error')
      return false
    } finally {
      busy.value = null
    }
  }

  /** "Pasar al equipo", under an answer that did not help: with the question it was. */
  function passToTeam(answerId: string) {
    const at = chat.value.messages.findIndex((m) => m.id === answerId)
    const question = chat.value.messages.slice(0, at).filter((m) => m.from === 'me').at(-1)
    draft.value = { message: question?.body ?? '', image: null }
  }
  function talkToTeam() {
    fresh()
    forTeam.value = true
  }

  function patch(id: string, change: (m: HelpMessage) => HelpMessage) {
    chat.value = { ...chat.value, messages: chat.value.messages.map((m) => (m.id === id ? change(m) : m)) }
  }
  async function rate(message: HelpMessage, value: 'up' | 'down') {
    const before = message.feedback ?? null
    const next = before === value ? null : value
    patch(message.id, (m) => ({ ...m, feedback: next }))
    try {
      await authedFetch('/api/help/feedback', { method: 'POST', body: { messageId: message.id, value: next } })
    } catch {
      patch(message.id, (m) => ({ ...m, feedback: before }))
    }
  }
  async function askColleague(message: HelpMessage, memberId: string) {
    try {
      const r = await authedFetch<{ asked: string[] }>('/api/help/request', { method: 'POST', body: { messageId: message.id, memberId, language: lang.value } })
      patch(message.id, (m) => ({ ...m, payload: { ...(m.payload as HelpPayload), asked: r.asked } }))
    } catch {
      showToast(t("Couldn't add the task.", 'No se ha podido añadir la tarea.'), 'error')
    }
  }

  // -------------------------------------------------------------- the guide
  /** Where "Llévame allí" goes; the guide's card appears once the page is there. */
  function startGuide(message: HelpMessage): string | null {
    const g = helpGuide(message.payload?.guide)
    if (!g) {
      guide.value = null
      return message.payload?.screen ?? null
    }
    guide.value = { messageId: message.id, key: g.key, step: 0, done: false }
    return g.path?.({ clinicId: store.currentClinicId }) ?? g.screen
  }
  function nextGuideStep() {
    const g = guide.value
    const steps = helpGuide(g?.key)?.steps.length ?? 0
    if (!g) return
    guide.value = g.step + 1 < steps ? { ...g, step: g.step + 1 } : { ...g, step: steps, done: true }
  }
  /** How many of an answer's steps are ticked, and which is next. Null when it is not being shown. */
  function guideProgress(message: HelpMessage): number | null {
    const g = guide.value
    if (!g || g.messageId !== message.id) return null
    const controls = helpGuide(g.key)?.steps.length ?? 0
    return Math.max(0, (message.payload?.steps?.length ?? 0) - controls) + g.step
  }

  // ------------------------------------------------------------------ opening
  async function show() {
    open.value = true
    void loadList()
    if (!unread.value) return
    // The dot was on: straight to what they answered.
    await loadList()
    const row = own.value?.find((c) => c.unread) ?? clinic.value.find((c) => c.unread)
    if (row) await openConversation(row)
  }
  const hide = () => {
    open.value = false
    guide.value = null
  }

  function forget() {
    fresh()
    own.value = null
    clinic.value = []
    unread.value = false
    open.value = false
  }

  /** Called by the staff layouts; the timers are made once for the whole app. */
  function start() {
    watch(me, (id, before) => {
      if (before && before !== id) forget()
      if (id) void countUnread()
    }, { immediate: true })
    if (started) return
    started = true
    const tick = () => {
      if (document.visibilityState !== 'visible') return
      if (open.value && chat.value.threadId) void refreshChat()
      else void countUnread()
    }
    setInterval(tick, 60_000)
    // Somebody waiting on the thread sees the answer sooner.
    setInterval(() => {
      if (open.value && chat.value.threadId && document.visibilityState === 'visible') void refreshChat()
    }, 15_000)
    document.addEventListener('visibilitychange', tick)
  }

  return {
    open, view, chat, loading, busy, own, clinic, listFailed, unread, forTeam, draft, from, guide, me,
    screen: computed(() => helpScreenOf(from.value)),
    start, show, hide, fresh, loadList, openConversation, ask, sendToTeam, passToTeam, talkToTeam, rate, askColleague,
    startGuide, nextGuideStep, guideProgress,
  }
}

/** A screenshot as it is sent: small enough to travel, big enough to read. Null when it is not a picture. */
export async function helpImageFrom(file: File): Promise<HelpImageDraft | null> {
  const MAX_SIDE = 1568
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL('image/jpeg', 0.85)
    const base64 = data.slice(data.indexOf(',') + 1)
    return base64.length * 0.75 > HELP_MAX_IMAGE_BYTES ? null : { base64, url: data }
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}
