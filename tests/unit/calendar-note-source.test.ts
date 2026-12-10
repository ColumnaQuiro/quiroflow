import { describe, it, expect } from 'vitest'
import { calendarNoteSource } from '../../utils/appointmentBlock'

// The block's note icon covers both notes the hover card shows.
describe('calendarNoteSource', () => {
  it('flags the visit note, the patient note, or both', () => {
    expect(calendarNoteSource('Traer resonancia', null)).toBe('appointment')
    expect(calendarNoteSource(null, 'Prefiere tardes')).toBe('patient')
    expect(calendarNoteSource('a', 'b')).toBe('both')
  })
  it('ignores blank notes', () => {
    expect(calendarNoteSource('  ', '\n')).toBeNull()
    expect(calendarNoteSource(undefined, undefined)).toBeNull()
  })
})
