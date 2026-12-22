import { describe, it, expect } from 'vitest'
import { readCareActivity } from '../../utils/careActivity'

// The staff record and the patient app's Cuidarme count the same days: a
// home exercise or a habit ticked, read through one function.
function fakeClient(byTable: Record<string, unknown[]>) {
  const calls: unknown[][] = []
  return {
    calls,
    client: {
      from(table: string) {
        const q: Record<string, unknown> = {}
        for (const m of ['select', 'eq', 'gte']) q[m] = (...a: unknown[]) => (calls.push([table, m, ...a]), q)
        q.then = (resolve: (v: unknown) => unknown) => resolve({ data: byTable[table] ?? null, error: null })
        return q
      },
    },
  }
}

describe('Care activity', () => {
  it('joins exercise days and habit days, and keeps each habit tick', async () => {
    const { calls, client } = fakeClient({
      patient_exercise_logs: [{ done_on: '2026-12-20' }, { done_on: '2026-12-21' }],
      habit_checkins: [{ habit: 'walk', done_at: '2026-12-21T09:00:00Z' }, { habit: 'water', done_at: '2026-12-22T10:00:00Z' }],
    })
    const { days, habitTicks } = await readCareActivity(client, 'p1', new Date('2026-12-22T12:00:00Z'))
    expect([...days].sort()).toEqual(['2026-12-20', '2026-12-21', '2026-12-22'])
    expect(habitTicks.map((t) => t.habit)).toEqual(['walk', 'water'])
    expect(habitTicks[1]).toMatchObject({ doneAt: '2026-12-22T10:00:00Z' })
    expect(calls).toContainEqual(['patient_exercise_logs', 'eq', 'patient_exercises.patient_id', 'p1'])
    expect(calls).toContainEqual(['habit_checkins', 'eq', 'patient_id', 'p1'])
  })

  it('reads four hundred days back, from the start of that day', async () => {
    const { calls, client } = fakeClient({})
    const { days } = await readCareActivity(client, 'p1', new Date('2026-12-22T12:00:00Z'))
    expect(days.size).toBe(0)
    expect(calls).toContainEqual(['patient_exercise_logs', 'gte', 'done_on', '2025-11-17'])
    expect(calls).toContainEqual(['habit_checkins', 'gte', 'done_at', '2025-11-17T00:00:00Z'])
  })
})
