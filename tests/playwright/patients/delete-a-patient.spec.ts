// From cypress/e2e/patients/delete-a-patient.cy.ts, which says why a patient
// with a factura cannot be deleted.
import type { Page } from '@playwright/test'
import { seedPatient, seedStaffAccount, task } from '../support/tasks'
import { button, expect, expectPath, login, test, text, visit } from '../support/test'

async function openDelete(page: Page, patientId: string) {
  await visit(page, `/patients/${patientId}`)
  await page.locator('button[aria-label="More actions"]').click()
  await button(page, 'Delete patient').click()
}

test.describe('Deleting a patient', () => {
  test('refuses a patient who holds an issued factura, and offers to archive', async ({ page }) => {
    const account = await seedStaffAccount()
    const patient = await seedPatient(account, 'Felipa', 'Facturada')
    const payment = await task('db:createPayment', { accountId: account.accountId, patientId: patient.id, amountCents: 4400, method: 'card' })
    await task('db:createFactura', {
      accountId: account.accountId,
      patientId: patient.id,
      paymentId: payment.id,
      number: 'F2026-0001',
      description: 'Sesion',
      amountCents: 4400,
    })
    await login(page, account)
    await openDelete(page, patient.id)

    await expect(text(page, 'This record cannot be deleted')).toBeVisible()
    await expect(text(page, 'VeriFactu')).toBeVisible()
    await expect(page.locator('button', { hasText: 'Delete permanently' })).toHaveCount(0)

    await button(page, 'Mark as inactive instead').click()
    await expect(text(page, 'Marked as inactive')).toBeVisible()
    await expect(page.locator('[data-cy=record-inactive]')).toContainText('Inactive')
    await expectPath(page, `/patients/${patient.id}`)
  })

  test('deletes a patient with nothing fiscal attached, once the name is typed', async ({ page }) => {
    const account = await seedStaffAccount()
    const patient = await seedPatient(account, 'Nuria', 'Nueva')
    await login(page, account)
    await openDelete(page, patient.id)

    await expect(text(page, 'Delete Nuria Nueva?')).toBeVisible()
    await expect(button(page, 'Delete permanently')).toBeDisabled()
    await page.locator('[data-cy=delete-patient-name]').fill('Nuria Nueva')
    await button(page, 'Delete permanently').click()

    await expectPath(page, '/patients')
    expect(await task('db:patientByName', { accountId: account.accountId, firstName: 'Nuria', lastName: 'Nueva' })).toBeNull()
  })

  test('takes the patient\'s stored files with it', async ({ page }) => {
    const account = await seedStaffAccount()
    const patient = await seedPatient(account, 'Olga', 'Olvidada')
    const file = await task<{ path: string }>('db:storePatientFile', { accountId: account.accountId, patientId: patient.id, fileName: 'resonancia.pdf' })
    expect(await task('db:patientFileStored', { path: file.path })).toBe(true)

    await login(page, account)
    await openDelete(page, patient.id)
    await page.locator('[data-cy=delete-patient-name]').fill('Olga Olvidada')
    const deleted = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().endsWith(`/api/patients/${patient.id}`))
    await button(page, 'Delete permanently').click()
    expect(await (await deleted).json()).toMatchObject({ deleted: true })

    await expectPath(page, '/patients')
    expect(await task('db:patientByName', { accountId: account.accountId, firstName: 'Olga', lastName: 'Olvidada' })).toBeNull()
    expect(await task('db:patientFileStored', { path: file.path })).toBe(false)
  })
})
