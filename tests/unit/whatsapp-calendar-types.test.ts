import { describe, expect, it } from 'vitest'
import { calendarTypes, readChosenDay, type CalendarType } from '../../server/utils/whatsappCalendarRules'

const type = (id: string, more: Partial<CalendarType> = {}): CalendarType => ({
  id,
  name: id,
  duration_minutes: 30,
  archived_at: null,
  sort_order: 0,
  stage: null,
  online_bookable_by: 'everyone',
  for_minors: false,
  for_referrals: false,
  class_capacity: null,
  online_payment_required: false,
  online_deposit_cents: null,
  default_price_cents: 4000,
  deposit_on_every_booking: false,
  ...more,
})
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
        type('deposit', { online_payment_required: true, online_deposit_cents: 2000 }),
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
