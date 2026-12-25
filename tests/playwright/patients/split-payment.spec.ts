// From cypress/e2e/patients/split-payment.cy.ts.
import { seedPatient, seedStaffAccount, task } from '../support/tasks'
import { button, expect, login, test, text, visit } from '../support/test'

test('Splitting a payment records separate cash + card entries and pays off the invoice', async ({ page }) => {
  const account = await seedStaffAccount()
  const patient = await seedPatient(account, 'Cora', 'Cashcard')
  await task('db:createInvoice', { accountId: account.accountId, patientId: patient.id, totalCents: 5000 })
  await login(page, account)
  await visit(page, `/patients/${patient.id}?tab=billing`)

  // The payment form snapshots the invoices as it opens, so the invoice has
  // to be on screen first.
  await expect(page.getByText('INV-').first()).toBeAttached()
  await button(page, 'Take payment').click()
  const form = page.locator('form', { has: page.locator('button', { hasText: 'Record payment' }) })

  // The first row defaults to the full 50,00 € in cash: 30 cash + 20 card.
  await form.locator('input[type="number"]').nth(0).fill('30')
  await button(form, 'Split into another method').click()
  await form.locator('input[type="number"]').nth(1).fill('20')
  // select 0 is the invoice picker, 1 the first row's method.
  await form.locator('select').nth(2).selectOption({ label: 'Card' })
  await expect(text(form, 'Total: 50,00 €')).toBeVisible()
  await button(form, 'Record payment').click()

  await expect(button(page, 'Take payment')).toBeVisible()
  await expect(page.getByText(/Outstanding/).first().locator('..')).toContainText('0,00 €')
  // One row for the receipt, saying how it was paid.
  const paidWith = page.locator('[data-cy=ledger-row]', { hasText: 'INV-' }).first().locator('[data-cy=ledger-paid-with]')
  await expect(paidWith).toContainText('Cash 30,00')
  await expect(paidWith).toContainText('Card 20,00')
})
