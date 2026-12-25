// From cypress/e2e/patients/patients.cy.ts.
import { seedPatient, seedStaffAccount } from '../support/tasks'
import { expect, expectPath, login, test, text, visit } from '../support/test'

test.describe('Patients', () => {
  test('creates a patient and lands on their detail page', async ({ page }) => {
    await login(page, await seedStaffAccount())
    await visit(page, '/patients')
    await page.locator('[data-cy=new-menu]').click()
    await page.locator('[data-cy=new-menu-patient]').click()

    await page.locator('#first-name').fill('Jane')
    await page.locator('#last-name').fill('Doe')
    await page.locator('#dob').fill('1990-05-15')
    await page.locator('#email').fill('jane.doe@example.test')
    await page.locator('#tags').fill('vip, referral')
    await page.locator('[data-cy=add-patient-save]').click()

    await expectPath(page, /^\/patients\/[0-9a-f-]+$/)
    await expect(text(page, 'Jane Doe')).toBeVisible()
  })

  test('lists a seeded patient and lets you open it from the table', async ({ page }) => {
    const account = await seedStaffAccount()
    const patient = await seedPatient(account, 'Bob', 'Smith')
    await login(page, account)
    await visit(page, '/patients')
    await text(page, 'Bob Smith').click()
    await expectPath(page, `/patients/${patient.id}`)
  })

  test('smoke-tests every patient detail tab', async ({ page }) => {
    const account = await seedStaffAccount()
    const patient = await seedPatient(account, 'Carol', 'White')
    await login(page, account)
    for (const tab of ['overview', 'clinical', 'progress', 'appointments', 'money', 'communications', 'attachments']) {
      await visit(page, `/patients/${patient.id}?tab=${tab}`)
      await expect(text(page, 'Carol White')).toBeVisible()
    }

    // The tabs' old names are in bookmarks: each lands on the tab that
    // absorbed it.
    const legacy = { 'visit-notes': 'Clinical', billing: 'Money', docs: 'Files', files: 'Files' }
    for (const [old, label] of Object.entries(legacy)) {
      await visit(page, `/patients/${patient.id}?tab=${old}`)
      await expect(page.locator('[role=tab]', { hasText: label }).first()).toHaveAttribute('aria-selected', 'true')
    }
  })
})
