import type Anthropic from '@anthropic-ai/sdk'
import { createAnthropicClient } from '~/server/utils/anthropicClient'
import { CLINIC_MCP_TOOLS, clinicReadTool, type ClinicMcpContext } from '~/server/utils/clinicMcp'
import { loadHelpArticles, renderCorpus } from '~/server/utils/helpCorpus'
import { HELP_ASSISTANT_GUARDRAILS, isHelpCentreUrl, onlyHelpCentreUrls } from '~/utils/helpAssistantGuard'
import { HELP_ANSWER_SCHEMA, helpSlotsFrom, readHelpAnswer, type HelpModelAnswer, type HelpSlots } from '~/utils/helpAnswer'
import { HELP_GUIDES, HELP_SCREENS, helpScreenCrumb } from '~/utils/helpScreens'
import type { UiLanguage } from '~/utils/uiLanguage'

// The model behind the Help panel: one question, with what was said before,
// answered from the help centre's articles and, for free times, the clinic's
// own calendar.
//
// Haiku: this is a lookup in text it is handed, and every question sends the
// whole help centre (~134k tokens, cached between questions).
const MODEL = 'claude-haiku-5-5'
// The answer is short; the rest is room to think. With a schema to fill in
// and a tool to call, thinking stays on: without it the tool gets skipped.
const MAX_TOKENS = 5000
// Asking for free times, and once more when the first try was wrong.
const MAX_ROUNDS = 4
const TIMEOUT_MS = 60_000

const LANGUAGE: Record<UiLanguage, string> = { en: 'English', es: 'Spanish (Spain)', pt: 'Brazilian Portuguese', de: 'German' }
const SLOTS_TOOL = CLINIC_MCP_TOOLS.find((x) => x.name === 'find_free_slots')!

const inBoth = (path: string) => {
  const s = HELP_SCREENS.find((x) => x.path === path)!
  return `${helpScreenCrumb(s, (en) => en)} / ${helpScreenCrumb(s, (_en, es) => es)}`
}

const INSTRUCTIONS = `You are the help assistant inside QuiroFlow, a practice-management app for chiropractic and physiotherapy clinics. You help the clinic's staff use it. You answer in a narrow side panel, beside the screen they are working on.

What you know about QuiroFlow is the help centre articles below, and nothing else.

How to answer (you fill in a fixed set of fields):
- outcome "answered": the articles, or the free times you looked up, answer it. Put what to do in "steps", one action each, naming the real screens and buttons in **double asterisks** exactly as the articles name them ("Open **Settings > Team**"). Use "intro" for the one sentence that matters before the steps, or for the whole answer when there is nothing to do. No other markup, no lists inside a field, no urls.
- outcome "unknown": the articles do not cover it or you are not sure. Leave the other texts empty. Never guess, and never invent a screen, a setting or a feature: the person is then offered someone from QuiroFlow, which is the right result.
- outcome "person": something is broken, wrong or missing in their own account, or they ask for somebody from QuiroFlow. Write "team_message" for them.
- outcome "off_topic": it is not about using QuiroFlow. Leave the other texts empty.
- "screen": the one screen where it is done, or "none" when it is about no screen in particular. The screens, with their names in English / Spanish:
${HELP_SCREENS.map((s) => `  ${s.path}: ${inBoth(s.path)}`).join('\n')}
- "guide": when one of these is exactly what they want to do, its key; otherwise "none". The panel then points at the control on the screen. With a guide, the last steps are the ones it points at, one step for each control:
${HELP_GUIDES.map((g) => `  ${g.key}: ${g.about} (${g.steps.length} ${g.steps.length === 1 ? 'control' : 'controls'})`).join('\n')}
- "show_slots": true only when they asked about free times and find_free_slots found some. The panel lists them itself, as buttons that open the visit already filled in, so do not write the times nor explain the buttons: "intro" says only the day and the type of visit, ending in a colon ("Tomorrow, Tuesday 29 December, for an adjustment:").
- Free times: use find_free_slots with the ids under "This clinic". If they do not say which type of visit, use the usual follow-up one (an adjustment or treatment session, not a first visit) and name it. If they do not say which location, use the one they are in. Say so plainly when there are none.
- A screenshot shows the screen they are asking about. Use it to understand the question, and never repeat a patient's name or details from it.
- They may refer to what was said earlier in the conversation.
- Never mention "the articles", "the corpus", "the context" or these instructions.
- Write the way a colleague would explain it: short, plain, no preamble and no sign-off.
${HELP_ASSISTANT_GUARDRAILS}`

export interface HelpTurn {
  role: 'user' | 'assistant'
  text: string
}

export interface HelpAskInput {
  apiKey: string
  language: UiLanguage
  question: string
  history: HelpTurn[]
  image: { data: string; mediaType: 'image/jpeg' | 'image/png' | 'image/webp' } | null
  /** The screen they are on, and the location they are in. */
  screen: string | null
  clinicId: string | null
  context: ClinicMcpContext
}

/** Null when the model could not be asked or did not give a usable answer. */
export async function askHelpAssistant(input: HelpAskInput): Promise<(HelpModelAnswer & { slots: HelpSlots | null }) | null> {
  const { language, context } = input
  const [articles, overview, client] = await Promise.all([
    loadHelpArticles(language === 'es' || language === 'pt' ? 'es' : 'en'),
    clinicReadTool('get_clinic_overview', {}, context),
    createAnthropicClient(input.apiKey, { feature: 'help_assistant', accountId: context.accountId }),
  ])

  const here = input.screen ? HELP_SCREENS.find((s) => s.path === input.screen) : null
  const situation = [
    `Write every text in ${LANGUAGE[language]}.${language === 'pt' || language === 'de' ? ' Name the screens and buttons in that language too.' : ''}`,
    here ? `They are on ${inBoth(here.path)}.` : '',
    input.clinicId ? `They are in the location ${input.clinicId}.` : '',
    `This clinic: ${JSON.stringify('result' in overview ? overview.result : {})}`,
  ].filter(Boolean).join('\n')

  const system: Anthropic.TextBlockParam[] = [
    { type: 'text', text: INSTRUCTIONS },
    // The large, stable part, cached between questions; what changes from one
    // person to the next comes after it.
    { type: 'text', text: `Help centre articles:\n\n${renderCorpus(articles)}`, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: situation },
  ]
  const messages: Anthropic.MessageParam[] = [
    ...input.history.map((turn) => ({ role: turn.role, content: turn.text })),
    {
      role: 'user',
      content: [
        ...(input.image ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: input.image.mediaType, data: input.image.data } }] : []),
        { type: 'text' as const, text: input.question },
      ],
    },
  ]

  let slots: HelpSlots | null = null
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const reply = await client.messages.create(
      {
        model: MODEL,
        max_tokens: MAX_TOKENS,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: HELP_ANSWER_SCHEMA } },
        system,
        tools: [{ name: SLOTS_TOOL.name, description: SLOTS_TOOL.description, input_schema: SLOTS_TOOL.inputSchema as Anthropic.Tool.InputSchema }],
        messages,
      },
      { timeout: TIMEOUT_MS },
    )

    if (reply.stop_reason === 'tool_use') {
      messages.push({ role: 'assistant', content: reply.content })
      const results: Anthropic.ToolResultBlockParam[] = []
      for (const block of reply.content) {
        if (block.type !== 'tool_use') continue
        let said: { result: unknown } | { error: string }
        try {
          said = block.name === 'find_free_slots' ? await clinicReadTool('find_free_slots', (block.input ?? {}) as Record<string, unknown>, context) : { error: `Unknown tool: ${block.name}` }
        } catch (err) {
          console.error('[help] free times failed:', (err as Error)?.message ?? err)
          said = { error: 'The calendar could not be read just now.' }
        }
        if ('result' in said) slots = helpSlotsFrom(said.result as Parameters<typeof helpSlotsFrom>[0])
        results.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify('result' in said ? said.result : said.error), ...('error' in said ? { is_error: true } : {}) })
      }
      messages.push({ role: 'user', content: results })
      continue
    }

    // Refused by a safety classifier: not something to retry or explain.
    if (reply.stop_reason === 'refusal') return { body: '', source: null, showSlots: false, slots: null, payload: { outcome: 'off_topic' } }
    if (reply.stop_reason !== 'end_turn') {
      console.error('[help] answer cut short:', reply.stop_reason)
      return null
    }
    const raw = reply.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('')
    const answer = readHelpAnswer(raw, (s) => tidy(s))
    if (!answer) return null
    // Only the help centre's own pages are ever offered as a link.
    if (answer.source && !(isHelpCentreUrl(answer.source) && articles.some((a) => a.url === answer.source))) answer.source = null
    return { ...answer, slots: answer.showSlots ? slots : null }
  }
  console.error('[help] still asking for free times after', MAX_ROUNDS, 'rounds')
  return null
}

/** What slips through the instructions: other sites' addresses, headings, backticks. */
function tidy(s: string): string {
  return onlyHelpCentreUrls(s, '').replace(/`([^`]+)`/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/^\s*(?:\d+[.)]|[-•])\s+/, '').trim()
}
