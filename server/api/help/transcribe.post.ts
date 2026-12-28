import { requireTeamMember } from '~/server/utils/requirePermission'
import { transcribeAudio } from '~/server/utils/voiceNoteTranscripts'

// "Dictar": the recording as text, for the person to read and send. Nothing
// is stored.
const MAX_BYTES = 4_000_000

export default defineEventHandler(async (event) => {
  await requireTeamMember(event)
  const body = await readBody<{ audio?: string; mimeType?: string }>(event)
  const mimeType = String(body?.mimeType ?? '')
  const bytes = Buffer.from(String(body?.audio ?? ''), 'base64')
  if (!bytes.length || bytes.length > MAX_BYTES || !/^audio\/(mp4|ogg|webm|mpeg|aac|wav)(;|$)/.test(mimeType)) throw createError({ statusCode: 400, statusMessage: 'That recording cannot be used' })
  const apiKey = useRuntimeConfig().mistralApiKey
  if (!apiKey) throw createError({ statusCode: 503, statusMessage: 'Dictation is unavailable right now' })
  const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('webm') ? 'webm' : mimeType.includes('ogg') ? 'ogg' : 'mp3'
  try {
    return { text: (await transcribeAudio(apiKey, new Uint8Array(bytes), mimeType, `dictation.${ext}`)) ?? '' }
  } catch (err) {
    console.error('[help/transcribe]', (err as Error)?.message ?? err)
    throw createError({ statusCode: 502, statusMessage: 'Dictation is unavailable right now' })
  }
})
