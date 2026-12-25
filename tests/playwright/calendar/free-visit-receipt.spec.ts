// From cypress/e2e/calendar/free-visit-receipt.cy.ts.
import { calendarView, todayAt } from '../support/calendar'
import { seedPatient, seedStaffAccount, task } from '../support/tasks'
import { button, expect, login, test, visit } from '../support/test'

test('Charging a free visit settles it and completes it, and reopens it for a product sold there', async ({ page }) => {
  const account = await seedStaffAccount()
  const type = await task('db:createAppointmentType', { accountId: account.accountId, name: 'Free talk', durationMinutes: 30, defaultPriceCents: 0 })
  const patient = await seedPatient(account, 'Gratis', 'Charla')
  await task('db:createServiceProduct', { accountId: account.accountId, name: 'Pillow', priceCents: 3500 })
  // Checked in, so billable whatever time of day the test runs.
  const appt = await task('db:createAppointment', {
    accountId: account.accountId,
    clinicId: account.clinicId,
    patientId: patient.id,
    practitionerId: account.teamMemberId,
    appointmentTypeId: type.id,
    startsAt: todayAt(10, 0),
    durationMinutes: 30,
    checkedIn: true,
  })

  await login(page, account)
  await visit(page, '/calendar')
  await calendarView(page, 'day')
  await expect(page.locator('[data-cy=grid-scroller][data-view=day]')).toBeAttached()
  await page.locator('[data-cy=appt-block]', { hasText: 'Gratis Charla' }).first().click()
  const sheet = page.locator('[data-cy=appt-sheet]')
  await sheet.locator('[data-cy=appt-tab-billing]').click()
  await button(sheet, 'Charge this visit').click()
  await expect(sheet.locator('[data-cy=appt-receipt-status]')).toContainText('Paid')

  let invoices = await task<any[]>('db:invoicesForAppointment', { appointmentId: appt.id })
  expect(invoices).toHaveLength(1)
  expect(invoices[0].status, 'nothing is owed on a free visit').toBe('paid')
  expect(invoices[0].total_cents).toBe(0)
  expect((await task('db:appointmentById', { appointmentId: appt.id })).status).toBe('completed')

  await sheet.locator('select', { hasText: 'Add a service or product' }).first().selectOption({ index: 1 })
  await expect(sheet.locator('[data-cy=appt-receipt-status]')).toContainText('Unpaid')
  await expect(sheet.getByText('Balance due:').first()).toContainText('35,00')
  invoices = await task<any[]>('db:invoicesForAppointment', { appointmentId: appt.id })
  expect(invoices).toHaveLength(1)
  expect(invoices[0].status, 'the product is owed').toBe('unpaid')
  expect(invoices[0].total_cents).toBe(3500)
})
