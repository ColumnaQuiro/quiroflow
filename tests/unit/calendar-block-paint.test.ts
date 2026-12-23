import { describe, expect, it } from 'vitest'
import { calendarBlockPaint } from '../../utils/calendarBlockPaint'

const visit = { stage: 'completed' as const, done: true, typeColor: '#1e40af' }

describe('calendarBlockPaint', () => {
  it('keeps the colour of a processed visit in Intenso, and greys it in Suave', () => {
    expect(calendarBlockPaint({ ...visit, color: 'solid' })).toMatchObject({ box: 'appt-block-done-solid', filled: false, style: { '--appt-type': '#1e40af' } })
    expect(calendarBlockPaint({ ...visit, color: 'soft' }).box).toBe('appt-block-done')
  })

  it('fills only a visit still to be processed', () => {
    expect(calendarBlockPaint({ ...visit, done: false, color: 'solid' })).toMatchObject({ box: 'appt-block-solid', filled: true, style: { background: '#1e40af' } })
    expect(calendarBlockPaint({ ...visit, done: false, color: 'soft' }).box).toBe('appt-block-live')
  })

  it('paints no-shows and cancelled visits the same in both', () => {
    for (const color of ['soft', 'solid'] as const) {
      expect(calendarBlockPaint({ stage: 'noshow', done: false, color, typeColor: '#1e40af' }).box).toBe('appt-block-noshow')
      expect(calendarBlockPaint({ stage: 'cancelled', done: false, color, typeColor: '#1e40af' }).style).toEqual({})
    }
  })

  it('falls back to the Suave looks with no type colour', () => {
    expect(calendarBlockPaint({ ...visit, typeColor: null, color: 'solid' }).box).toBe('appt-block-done')
  })
})
