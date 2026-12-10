import { serverSupabaseServiceRole } from '#supabase/server'
import { requireReceptionist } from '~/server/utils/requireGrowth'
import { loadReceptionistConfig } from '~/server/utils/receptionist'
import { applySuggestion, type SuggestionEdit, type SuggestionKind } from '~/utils/receptionistSuggestions'
import { resolveCardId, sheetCards, sheetFromChangedCards } from '~/utils/receptionistKnowledge'

// Approving a suggestion: its lines, as the person may have edited them, go
// on the cards, and the suggestion is marked applied.
//
// The cards are the ones "Lo que sabe" renders to (utils/receptionistKnowledge.ts
// sheetCards): one per section, then each of "Otras preguntas". The change is
// made on those cards, exactly as before, and put back into the sheet by
// sheetFromChangedCards -- new lines to the section's "Otros datos", a
// corrected line clearing the field it came from, a new card under "Otras
// preguntas". A suggestion written against a card from before the sheet names
// that card's old id, which resolveCardId turns into the section it went to.
//
// The change is worked out against the cards as they are saved now, not as
// the page read them, and written only if nobody saved the settings in
// between (the same updated_at guard as config.put.ts): the cards are one
// list, and a write from a stale copy is how four cards went missing on
// 31 Oct 2026. The write goes through the guard's client, so the audit trail
// on receptionist_config names the person.

interface Body {
  title?: unknown
  lines?: unknown
  /** Where the lines go: a card's id, or null for a card of their own. */
  cardId?: unknown
}

export default defineEventHandler(async (event) => {
  const { supabase, teamMember } = await requireReceptionist(event)
  const accountId = teamMember.account_id
  const id = getRouterParam(event, 'id')
  const body = (await readBody<Body>(event).catch(() => null)) ?? {}
  const service = serverSupabaseServiceRole(event) as any

  const { data: row } = await service.from('receptionist_suggestions').select('id, kind, card_id, title, add_lines, remove_lines, status').eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Suggestion not found' })
  if (row.status !== 'pending') throw createError({ statusCode: 409, statusMessage: 'already_decided' })

  const edit: SuggestionEdit = {}
  if (typeof body.title === 'string') edit.title = body.title
  if (Array.isArray(body.lines)) edit.lines = body.lines.filter((l): l is string => typeof l === 'string')
  if (body.cardId === null || typeof body.cardId === 'string') edit.cardId = body.cardId as string | null
  if (edit.lines && edit.lines.some((l) => l.includes('___'))) throw createError({ statusCode: 400, statusMessage: 'Fill in every ___ before saving it' })

  const config = await loadReceptionistConfig(supabase, accountId)
  const sheet = config.knowledgeSheet
  if (edit.cardId) edit.cardId = resolveCardId(sheet, edit.cardId)
  const result = applySuggestion(
    sheetCards(sheet),
    { kind: row.kind as SuggestionKind, cardId: resolveCardId(sheet, row.card_id), title: row.title, addLines: row.add_lines ?? [], removeLines: row.remove_lines ?? [] },
    edit,
  )
  // card_gone, line_gone or empty: the page says which.
  if ('error' in result) throw createError({ statusCode: 409, statusMessage: result.error })
  const next = sheetFromChangedCards(sheet, result.cards)

  let update = supabase.from('receptionist_config').update({ knowledge_sheet: next as never, knowledge: sheetCards(next) as never }).eq('account_id', accountId)
  update = config.updatedAt ? update.eq('updated_at', config.updatedAt) : update
  const { data: written, error } = await update.select('account_id')
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  if (!written?.length) throw createError({ statusCode: 409, statusMessage: 'settings_changed' })

  const decided: Record<string, unknown> = { status: 'applied', decided_at: new Date().toISOString(), decided_by: teamMember.id }
  // What was actually added, for the history and for not suggesting it again.
  if (edit.lines) decided.add_lines = edit.lines.map((l) => l.trim()).filter(Boolean)
  if (edit.title) decided.title = edit.title.trim().slice(0, 120) || row.title
  const { error: markError } = await service.from('receptionist_suggestions').update(decided).eq('id', row.id).eq('status', 'pending')
  if (markError) console.error('[receptionist-suggestions] applied but not marked:', markError.message)

  return { config: await loadReceptionistConfig(supabase, accountId) }
})
