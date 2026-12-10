import type Anthropic from '@anthropic-ai/sdk'
import { AI_DRAFT_MODEL, AI_DRAFT_TIMEOUT_MS, runAiDraft } from './aiDraft'
import { SHEET_FILL_SCHEMA } from '~/utils/receptionistKnowledge'
import { CLINIC_WEBSITE_PROMPT, INTERVIEW_ANSWER_PROMPT, interviewAnswerMessage } from '~/utils/receptionistKnowledgeInterview'

// The two model calls behind "Preparar a Alba" (utils/receptionistKnowledgeInterview.ts):
// reading a clinic's website into its sheet, and putting one written answer
// into the fields it belongs to. Built on the "Create with AI" builders'
// call (aiDraft.ts): same model, same budget per clinic, same rule that
// nothing is written -- what they return goes back to the page as an
// unsaved sheet, and the clinic's own Save is what the receptionist reads.

export type SheetFillResult =
  | { outcome: 'filled'; value: unknown }
  | { outcome: 'refused' | 'too_long' | 'unreadable' }

/**
 * The website, fetched by the model's own web_fetch tool, limited to the
 * clinic's domain. Fetched on Anthropic's side rather than ours, so a typed
 * address can never make this server request one of its own neighbours.
 */
export async function readClinicWebsite(client: Anthropic, url: URL): Promise<SheetFillResult> {
  const domain = url.hostname.replace(/^www\./, '')
  const started = Date.now()
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: `The clinic's website: ${url.toString()}` }]
  // A server tool can pause a long turn; it is continued, within the time a
  // Netlify function has (AI_DRAFT_TIMEOUT_MS), at most twice.
  for (let round = 0; round < 3; round++) {
    const left = AI_DRAFT_TIMEOUT_MS - (Date.now() - started)
    if (left < 5_000) return { outcome: 'too_long' }
    const message = await client.beta.messages.create(
      {
        model: AI_DRAFT_MODEL,
        max_tokens: 16000,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'low', format: { type: 'json_schema', schema: SHEET_FILL_SCHEMA as Record<string, unknown> } },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: CLINIC_WEBSITE_PROMPT,
        tools: [{ type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 5, allowed_domains: [domain] }],
        messages,
      },
      { timeout: left, maxRetries: 0 },
    )
    if (message.stop_reason === 'refusal') return { outcome: 'refused' }
    if (message.stop_reason === 'max_tokens') return { outcome: 'too_long' }
    if (message.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: message.content as Anthropic.Beta.BetaContentBlockParam[] })
      continue
    }
    const texts = message.content.filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text').map((block) => block.text)
    // The answer is the last text: anything said before a fetch is not the sheet.
    for (const candidate of [texts[texts.length - 1] ?? '', texts.join('')]) {
      try {
        return { outcome: 'filled', value: JSON.parse(candidate) }
      } catch {
        // the next reading
      }
    }
    return { outcome: 'unreadable' }
  }
  return { outcome: 'too_long' }
}

/** One answer from the interview, into the sheet's shape. */
export async function readInterviewAnswer(client: Anthropic, input: { question: string; answer: string }): Promise<SheetFillResult> {
  const result = await runAiDraft(client, {
    maxTokens: 8000,
    system: INTERVIEW_ANSWER_PROMPT,
    user: interviewAnswerMessage(input),
    schema: SHEET_FILL_SCHEMA,
  })
  if (result.outcome !== 'answered') return { outcome: result.outcome }
  return result.value ? { outcome: 'filled', value: result.value } : { outcome: 'unreadable' }
}
