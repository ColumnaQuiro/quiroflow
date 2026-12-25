import { dateInputValue } from '../../../cypress/support/calendar'
import { expect, text } from './test'
import type { Page } from '@playwright/test'

export { SEEDED_PRACTITIONER, todayAt } from '../../../cypress/support/calendar'

export async function calendarView(page: Page, view: 'day' | 'workweek' | 'week' | 'month') {
  await page.locator('[data-cy=calendar-view]').click()
  await page.locator(`[data-cy=calendar-view-${view}]`).click()
  await expect(page.locator(`[data-cy=calendar-view][data-view=${view}]`)).toBeVisible()
}

/**
 * Opens "+ › New appointment" once the page holds the practitioners: the
 * panel reads its prefill as it mounts (cypress/support/calendar.ts tells the
 * whole story).
 */
export async function openNewAppointmentPanel(page: Page, practitioner: string) {
  const menu = page.locator('[data-cy=practitioner-picker-menu]')
  await page.locator('[data-cy=practitioner-picker]').click()
  await expect(text(menu, practitioner)).toBeVisible()
  await page.locator('[data-cy=practitioner-picker]').click()
  await expect(menu).toHaveCount(0)

  await page.locator('[data-cy=new-menu]').click()
  await page.locator('[data-cy=new-menu-appointment]').click()
  await expect(page.locator('[data-cy=create-patient-search]')).toBeVisible()
}

export async function expectDay(page: Page, day: Date) {
  await expect(page.locator('[data-cal-col]').first()).toHaveAttribute('data-day-key', dateInputValue(day))
}
