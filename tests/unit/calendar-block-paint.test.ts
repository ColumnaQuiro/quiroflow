import { describe, expect, it } from 'vitest'
import { calendarBlockPaint } from '../../utils/calendarBlockPaint'

const visit = { stage: 'completed' as const, done: true, typeColor: '#1e40af' }

describe('calendarBlockPaint', () => {
  it('keeps the colour of a processed visit in Intenso, and greys it in Suave', () => {
    expect(calendarBlockPaint({ ...visit, color: 'solid' })).toMatchObject({ box: 'appt-block-done-solid', bar: true, style: { '--appt-type': '#1e40af' } })
    expect(calendarBlockPaint({ ...visit, color: 'soft' }).box).toBe('appt-block-done')
  })

  it('fills only a visit still to be processed', () => {
    expect(calendarBlockPaint({ ...visit, done: false, color: 'solid' })).toMatchObject({ box: 'appt-block-solid', bar: false, style: { background: '#1e40af' } })
    expect(calendarBlockPaint({ ...visit, done: false, color: 'soft' }).box).toBe('appt-block-live')
  })

  it('keeps the type on the bar of a no-show and a cancelled visit in Suave, and draws none in Intenso', () => {
    for (const stage of ['noshow', 'cancelled'] as const) {
      const box = `appt-block-${stage}`
      expect(calendarBlockPaint({ stage, done: false, color: 'soft', typeColor: '#1e40af' })).toEqual({ box, bar: true, style: { '--appt-type': '#1e40af' } })
      expect(calendarBlockPaint({ stage, done: false, color: 'solid', typeColor: '#1e40af' })).toMatchObject({ box: expect.stringContaining(box), bar: false })
    }
    expect(calendarBlockPaint({ stage: 'noshow', done: false, color: 'solid', typeColor: '#1e40af' }).box).toContain('appt-block-noshow-solid')
  })

  it('falls back to the Suave looks with no type colour', () => {
    expect(calendarBlockPaint({ ...visit, typeColor: null, color: 'solid' }).box).toBe('appt-block-done')
  })
})
