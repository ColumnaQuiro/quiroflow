// From cypress/e2e/calendar/reschedule.cy.ts.
import { SEEDED_PRACTITIONER, calendarView, expectDay, openNewAppointmentPanel } from '../support/calendar'
import { seedPatient, seedStaffAccount, task } from '../support/tasks'
import { button, expect, login, test, text, visit } from '../support/test'

test('Reschedule mode moves an appointment to a different week via button + slot click, not drag', async ({ page }) => {
  const account = await seedStaffAccount()
  await task('db:createAppointmentType', { accountId: account.accountId, name: 'Consultation', durationMinutes: 30 })
  await seedPatient(account, 'Alice', 'Anderson')
  await login(page, account)
  await visit(page, '/calendar')
  await calendarView(page, 'day')
  await expect(page.locator('[data-cy=grid-scroller][data-view=day]')).toBeAttached()

  await openNewAppointmentPanel(page, SEEDED_PRACTITIONER)
  const sheet = page.locator('[data-cy=create-sheet]')
  await sheet.locator('[data-cy=create-patient-search]').fill('Alice')
  await sheet.locator('[data-cy=create-patient-result]', { hasText: 'Alice Anderson' }).first().click()
  await sheet.locator('[data-cy=create-type]', { hasText: 'Consultation' }).first().click()
  // Named explicitly: a visit with no practitioner never reaches the grid.
  await sheet.locator('[data-cy=create-practitioner]', { hasText: SEEDED_PRACTITIONER }).first().click()
  await sheet.locator('[data-cy=create-submit]').click()
  await expect(sheet).toHaveCount(0)

  const visitBlock = page.locator('[data-cy=appt-block]', { hasText: 'Alice Anderson' })
  await visitBlock.first().click()
  await expect(page.locator('[data-cy=appt-sheet]')).toBeVisible()
  await page.locator('[data-cy=move-appointment]').click()

  // The panel closes and the picking banner takes its place, with the visit
  // still on its original day.
  await expect(page.locator('[data-cy=appt-sheet]')).toHaveCount(0)
  await expect(text(page, 'Rescheduling')).toBeVisible()
  await expect(visitBlock.first()).toBeVisible()

  // A full week forward, one day at a time, still in reschedule mode: the gap
  // drag-and-drop cannot cross.
  for (let i = 0; i < 7; i++) await page.locator('[aria-label="Next"]').click()
  const nextWeek = new Date()
  nextWeek.setDate(nextWeek.getDate() + 7)
  await expectDay(page, nextWeek)
  // The last reload of the range may still be in flight, as in the original.
  await page.waitForTimeout(300)

  await page.locator('[data-cal-col]').first().click({ position: { x: 30, y: 60 } })
  const heading = page.locator('h2', { hasText: 'Reschedule appointment' })
  await expect(heading.first()).toBeVisible()
  await expect(text(page, 'Alice Anderson')).toBeVisible()
  await button(page, 'Move appointment').click()
  await expect(heading).toHaveCount(0)
  await expect(page.getByText('Rescheduling')).toHaveCount(0)

  // Now on this day, and gone from the original one but for its marker.
  await expect(visitBlock.first()).toBeVisible()
  for (let i = 0; i < 7; i++) await page.locator('[aria-label="Previous"]').click()
  await expectDay(page, new Date())
  await expect(page.locator('[data-cy=moved-away-marker]', { hasText: 'Alice Anderson' }).first()).toContainText('Moved to')
  await expect(visitBlock).toHaveCount(0)
})
