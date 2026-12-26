import type { Database } from '~/types/database.types'
import { typeAsksForDeposit } from '~/utils/depositRelease'
import { offeredAppointmentTypes } from '~/utils/receptionistTypes'

const DAY = /^\d{4}-\d{2}-\d{2}$/

export type CalendarType = Pick<
  Database['public']['Tables']['appointment_types']['Row'],
  'id' | 'name' | 'duration_minutes' | 'archived_at' | 'sort_order' | 'stage' | 'online_bookable_by' | 'for_minors' | 'for_referrals' | 'class_capacity' | 'online_payment_required' | 'online_deposit_cents' | 'default_price_cents' | 'deposit_on_every_booking'
>

/**
 * The visits a patient may book here: the ones booked online by somebody who
 * has been before. Never a first visit, a class, one that asks for a deposit
 * (it is paid on a page this has no way to open) or one for children or
 * referrals, which need more than a day and a time.
 */
export function calendarTypes<T extends CalendarType>(
  all: T[],
  chosen: string[] | null,
  bookedOnline: (type: T) => boolean,
): T[] {
  return offeredAppointmentTypes(all, chosen ?? []).filter(
    (type) =>
      bookedOnline(type) &&
      !type.stage?.startsWith('first_visit') &&
      type.online_bookable_by !== 'new_patients' &&
      !type.for_minors &&
      !type.for_referrals &&
      type.class_capacity == null &&
      !typeAsksForDeposit(type, 'online'),
  )
}

/** What the phone sends for a chosen day: a date, or from older ones the milliseconds of its midnight. */
export function readChosenDay(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value)
  if (DAY.test(text)) return text
  if (!/^\d{12,13}$/.test(text)) return null
  return new Date(Number(text)).toISOString().slice(0, 10)
}
