import { describe, expect, it } from 'vitest'
import { calendarTypes, readChosenDay } from '../../server/utils/whatsappCalendarRules'

const type = (id: string, more: Record<string, unknown> = {}) =>
  ({ id, name: id, duration_minutes: 30, archived_at: null, sort_order: null, stage: null, online_bookable_by: null, for_minors: false, for_referrals: false, class_capacity: null, ...more }) as Parameters<typeof calendarTypes>[0][number]
const ids = (all: ReturnType<typeof type>[], chosen: string[] | null = null) => calendarTypes(all, chosen, (t) => t.id !== 'desk only').map((t) => t.id)

describe('the visits the WhatsApp calendar may book', () => {
  it('are the ones booked online that need only a day and a time', () => {
    expect(
      ids([
        type('follow-up'),
        type('desk only'),
        type('archived', { archived_at: '2026-01-01' }),
        type('first', { stage: 'first_visit' }),
        type('offer', { stage: 'first_visit_offer' }),
        type('new', { online_bookable_by: 'new_patients' }),
        type('children', { for_minors: true }),
        type('referral', { for_referrals: true }),
        type('class', { class_capacity: 8 }),
      ]),
    ).toEqual(['follow-up'])
  })
  it('are only those the clinic chose, when it chose', () => {
    expect(ids([type('a'), type('b')], ['b'])).toEqual(['b'])
  })
})

describe('the day a phone sends', () => {
  it('is a date, or the milliseconds of one', () => {
    expect(readChosenDay('2027-01-07')).toBe('2027-01-07')
    expect(readChosenDay(String(Date.UTC(2027, 0, 7)))).toBe('2027-01-07')
    expect(readChosenDay('7 enero')).toBeNull()
    expect(readChosenDay(undefined)).toBeNull()
  })
})
