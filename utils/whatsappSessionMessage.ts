// What a WhatsApp step sends instead of its template when the person is
// already talking to the clinic: Meta lets a business write freely -- any
// text, a voice note -- for 24 hours after the person's last message, and
// only templates outside that window. An agency's lead flow leans on exactly
// this ("if they answered, send the audio; if not, the template"), so a step
// can carry both and the sender picks.
//
// The template stays the step's message: it is what goes out whenever the
// window is closed, the free message is refused, or this is a test send.
//
// Pure, with no `~` imports: the app auto-imports this directory too.

export interface SessionAudio {
  storage_path: string
  filename?: string
  mime_type?: string
}

export interface SessionMessage {
  text: string
  audio: SessionAudio | null
}

/** Meta's limit on a free-form text body. */
export const SESSION_TEXT_MAX = 4096

/** WhatsApp's free-form window: 24 hours from the person's last message. */
export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * A step's `session` setting, cleaned; null when it would send nothing. With
 * the account, a voice note stored anywhere but that clinic's own folder is
 * dropped: the path comes from the step's config, and the sender signs it
 * with the service role.
 */
export function sessionMessageOf(config: Record<string, unknown> | null | undefined, accountId?: string): SessionMessage | null {
  const raw = config?.session
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, unknown>
  const text = typeof s.text === 'string' ? s.text.trim().slice(0, SESSION_TEXT_MAX) : ''
  const a = s.audio && typeof s.audio === 'object' ? (s.audio as Record<string, unknown>) : null
  const audio = a && typeof a.storage_path === 'string' && a.storage_path && (!accountId || a.storage_path.startsWith(`${accountId}/`))
    ? { storage_path: a.storage_path, filename: typeof a.filename === 'string' ? a.filename : undefined, mime_type: typeof a.mime_type === 'string' ? a.mime_type : undefined }
    : null
  if (!text && !audio) return null
  return { text, audio }
}

/** Whether a message from them at `lastInboundAt` still opens the window at `now`. */
export function inServiceWindow(lastInboundAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!lastInboundAt) return false
  const at = new Date(lastInboundAt).getTime()
  if (!Number.isFinite(at)) return false
  return now.getTime() - at < SERVICE_WINDOW_MS
}

/** {{first_name}} and friends, filled the way an email step fills its text. */
export function fillSessionText(text: string, value: (key: string) => string): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => value(key)).trim()
}
