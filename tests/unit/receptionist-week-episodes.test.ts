import { describe, expect, it, vi } from 'vitest'

import { weekEpisodes } from '../../server/utils/receptionistSuggestions'
import { HANDOVER_NOTE_PREFIX } from '../../utils/receptionistSuggestions'

vi.mock('~/server/utils/anthropicClient', () => ({ createAnthropicClient: vi.fn() }))
vi.mock('~/server/utils/receptionist', () => ({ receptionistHandlesNewLeads: vi.fn() }))

// The weekly run read almost nothing from 2 Dec 2026 to 2 Jan 2027: it took
// every message stored with a purpose for an automation's, and a person's is
// stored with 'other'. Each half was tested and the reads between them were
// not, so this one runs them over rows as production stores them.

type Row = Record<string, unknown>

/** Just enough of PostgREST: the filters the run uses, over rows in memory. `or` is left to the test. */
function db(tables: Record<string, Row[]>) {
  return {
    from(name: string) {
      let rows = [...(tables[name] ?? [])]
      const keep = (test: (r: Row) => boolean) => { rows = rows.filter(test); return query }
      const query: any = {
        select: () => query,
        order: () => query,
        or: () => query,
        limit: () => query,
        eq: (c: string, v: unknown) => keep((r) => r[c] === v),
        neq: (c: string, v: unknown) => keep((r) => r[c] !== v),
        is: (c: string, v: unknown) => keep((r) => (r[c] ?? null) === v),
        not: (c: string) => keep((r) => (r[c] ?? null) !== null),
        gte: (c: string, v: string) => keep((r) => String(r[c]) >= v),
        in: (c: string, v: unknown[]) => keep((r) => v.includes(r[c])),
        then: (done: (r: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
      }
      return query
    },
  }
}

const now = new Date('2026-12-28T07:00:00Z')
const wa = (patient_id: string, at: string, over: Row): Row => ({ account_id: 'a', patient_id, lead_id: null, created_at: `2026-12-22T${at}:00Z`, direction: 'outbound', sent_by_ai: false, purpose: 'other', template_name: null, rule_id: null, automation_action_id: null, origin: null, ...over })

describe('weekEpisodes', () => {
  it('finds the team\'s answers as they are stored, in all three kinds', async () => {
    const service = db({
      inbox_notes: [{ account_id: 'a', conversation_key: 'handed', author_id: null, body: `${HANDOVER_NOTE_PREFIX}Pregunta por el aparcamiento.`, created_at: '2026-12-22T10:01:00Z' }],
      inbox_reply_drafts: [{ account_id: 'a', conversation_key: 'drafted', body: 'Mi compañera te lo dirá.', created_at: '2026-12-22T10:01:00Z' }],
      whatsapp_messages: [
        wa('handed', '10:00', { direction: 'inbound', body_preview: '¿Hay parking?' }),
        wa('handed', '11:00', { body_preview: 'Hay zona azul.', origin: 'business_app' }),
        wa('followed', '10:00', { direction: 'inbound', body_preview: '¿Cuánto dura?' }),
        wa('followed', '10:01', { body_preview: 'Media hora.', sent_by_ai: true }),
        wa('followed', '10:30', { body_preview: 'Cuenta con una hora.' }),
        wa('drafted', '10:00', { direction: 'inbound', body_preview: '¿Hay ascensor?' }),
        wa('drafted', '10:30', { body_preview: 'Sí, hay ascensor.', origin: 'business_app' }),
      ],
    })
    const episodes = await weekEpisodes(service, 'a', now)
    expect(episodes.map((e) => [e.key, e.kind])).toEqual([['handed', 'handover'], ['followed', 'team_after'], ['drafted', 'draft_replaced']])
  })

  it('does not take an automation for a person', async () => {
    const service = db({
      inbox_reply_drafts: [{ account_id: 'a', conversation_key: 'p', body: 'Te lo miro.', created_at: '2026-12-22T10:01:00Z' }],
      whatsapp_messages: [
        wa('p', '10:00', { direction: 'inbound', body_preview: '¿Hay ascensor?' }),
        wa('p', '10:30', { body_preview: 'Recordatorio de tu cita', template_name: 'recordatorio', purpose: 'confirmation' }),
      ],
    })
    expect(await weekEpisodes(service, 'a', now)).toEqual([])
  })
})
