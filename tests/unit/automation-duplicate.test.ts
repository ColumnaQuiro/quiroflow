import { describe, expect, it } from 'vitest'
import { copyAutomationName, copyAutomationSteps } from '../../utils/automationDuplicate'
import { structuralErrors, type DraftStep } from '../../utils/automationTree'

// "Duplicate" on an automation: the copy's steps and its name.

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const tree: DraftStep[] = [
  { id: uuid(1), action_type: 'delay', position: 0, parent_id: null, branch: null, config: { delay_minutes: 60 } },
  { id: uuid(2), action_type: 'wait_until', position: 1, parent_id: null, branch: null, config: { event: 'appointment.booked', timeout_minutes: 600 } },
  { id: uuid(3), action_type: 'tag', position: 0, parent_id: uuid(2), branch: 'met', config: { mode: 'add', tag: 'volvio' } },
  { id: uuid(4), action_type: 'notify', position: 0, parent_id: uuid(2), branch: 'timeout', config: { to: { patients_practitioner: true }, title: 'Llamar' } },
]

describe('copyAutomationSteps', () => {
  let next = 100
  const copy = copyAutomationSteps(tree, () => uuid(next++))

  it('gives every step a new id', () => {
    expect(copy.map((s) => s.id)).toEqual([uuid(100), uuid(101), uuid(102), uuid(103)])
    expect(copy.some((s) => tree.some((o) => o.id === s.id))).toBe(false)
  })

  it('hangs each copy from the copy of its parent, on the same outlet', () => {
    expect(copy[2]).toMatchObject({ parent_id: uuid(101), branch: 'met', position: 0 })
    expect(copy[3]).toMatchObject({ parent_id: uuid(101), branch: 'timeout', position: 0 })
    expect(structuralErrors(copy, false)).toEqual([])
  })

  it('copies the settings without sharing them with the original', () => {
    expect(copy[3]!.config).toEqual(tree[3]!.config)
    ;(copy[3]!.config.to as Record<string, unknown>).team_member_id = 'x'
    expect(tree[3]!.config.to).toEqual({ patients_practitioner: true })
  })
})

describe('copyAutomationName', () => {
  it('adds the word for "copy"', () => {
    expect(copyAutomationName('Recordatorio', 'copia', ['Recordatorio'])).toBe('Recordatorio (copia)')
  })

  it('counts on when that name is taken', () => {
    expect(copyAutomationName('Recordatorio', 'copia', ['Recordatorio', 'Recordatorio (copia)'])).toBe('Recordatorio (copia 2)')
    expect(copyAutomationName('Recordatorio', 'copia', ['recordatorio (COPIA)', 'Recordatorio (copia 2)'])).toBe('Recordatorio (copia 3)')
  })

  it('a copy of a copy counts on from the original name', () => {
    expect(copyAutomationName('Recordatorio (copia)', 'copia', ['Recordatorio', 'Recordatorio (copia)'])).toBe('Recordatorio (copia 2)')
    expect(copyAutomationName('Recordatorio (copia 2)', 'copia', ['Recordatorio (copia)', 'Recordatorio (copia 2)'])).toBe('Recordatorio (copia 3)')
  })

  it('stays within the 160 characters a name may have', () => {
    const long = 'x'.repeat(160)
    const name = copyAutomationName(long, 'copia', [long])
    expect(name.length).toBeLessThanOrEqual(160)
    expect(name.endsWith(' (copia)')).toBe(true)
  })
})
