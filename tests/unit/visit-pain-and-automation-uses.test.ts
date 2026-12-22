import { describe, it, expect } from 'vitest'
import { readVisitPain } from '../../utils/visitPain'
import { readRuleActionTypes, readWhatsappTemplateUses } from '../../utils/automationUses'

// One fake query: every filter returns itself, and awaiting it gives `rows`.
function fakeClient(rows: (table: string, calls: unknown[][]) => unknown[]) {
  const calls: unknown[][] = []
  return {
    calls,
    client: {
      from(table: string) {
        const q: Record<string, unknown> = {}
        for (const m of ['select', 'eq', 'in']) q[m] = (...a: unknown[]) => (calls.push([table, m, ...a]), q)
        q.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows(table, calls), error: null })
        return q
      },
    },
  }
}

describe('A visit’s pain', () => {
  it('takes the practitioner’s score over the patient’s, and says when only the patient scored', async () => {
    const { client } = fakeClient(() => [
      { appointment_id: 'a', practitioner_score: 4, patient_score: 7 },
      { appointment_id: 'b', practitioner_score: null, patient_score: 6 },
      { appointment_id: 'c', practitioner_score: 0, patient_score: null },
      { appointment_id: 'd', practitioner_score: null, patient_score: null },
    ])
    const pain = await readVisitPain(client, ['a', 'b', 'c', 'd'])
    expect(pain.get('a')).toEqual({ score: 4, byPatient: false })
    expect(pain.get('b')).toEqual({ score: 6, byPatient: true })
    expect(pain.get('c')).toEqual({ score: 0, byPatient: false })
    expect(pain.has('d')).toBe(false)
  })

  it('reads in chunks of 200, and nothing for no visits', async () => {
    const { calls, client } = fakeClient(() => [])
    await readVisitPain(client, Array.from({ length: 450 }, (_, i) => `v${i}`))
    expect(calls.filter((c) => c[1] === 'in').map((c) => (c[3] as string[]).length)).toEqual([200, 200, 50])
    const none = fakeClient(() => [])
    expect((await readVisitPain(none.client, [])).size).toBe(0)
    expect(none.calls).toEqual([])
  })
})

describe('What automations send', () => {
  it('gives the kinds of step of some rules, and reads nothing for none', async () => {
    const { client } = fakeClient(() => [{ action_type: 'email' }, { action_type: 'whatsapp_template' }, { action_type: 'email' }])
    expect([...(await readRuleActionTypes(client, ['r1']))].sort()).toEqual(['email', 'whatsapp_template'])
    const none = fakeClient(() => [])
    expect((await readRuleActionTypes(none.client, [])).size).toBe(0)
    expect(none.calls).toEqual([])
  })

  it('lists each WhatsApp template a step sends, with its rule, skipping steps with none', async () => {
    const { calls, client } = fakeClient(() => [
      { rule_id: 'r1', config: { template_name: 'recordatorio' }, automation_rules: null },
      { rule_id: 'r2', config: {}, automation_rules: null },
    ])
    expect(await readWhatsappTemplateUses(client)).toEqual([{ name: 'recordatorio', ruleId: 'r1', campaign: false }])
    expect(calls).toContainEqual(['automation_actions', 'eq', 'action_type', 'whatsapp_template'])
  })
})
