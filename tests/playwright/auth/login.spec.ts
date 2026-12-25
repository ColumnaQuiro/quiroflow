// From cypress/e2e/auth/login.cy.ts.
import { seedStaffAccount } from '../support/tasks'
import { button, expect, expectPath, login, test, text, visit } from '../support/test'

test.describe('Login', () => {
  test('shows an error for invalid credentials', async ({ page }) => {
    await visit(page, '/login')
    await page.locator('#email').fill('nobody@example.test')
    await page.locator('#password').fill('wrong-password')
    await button(page, 'Sign in').click()
    await expect(text(page, 'Wrong email or password.')).toBeVisible()
    await expectPath(page, '/login')
  })

  test('logs in and reaches the dashboard', async ({ page }) => {
    const account = await seedStaffAccount()
    await visit(page, '/login')
    await page.locator('#email').fill(account.email)
    await page.locator('#password').fill(account.password)
    await button(page, 'Sign in').click()
    await expectPath(page, '/dashboard')
    // Enabled once the person's saved layout has loaded, which waits for the account.
    await expect(page.locator('[data-cy=dashboard-choose]')).toBeEnabled({ timeout: 20_000 })
  })

  test('logs out and blocks the dashboard afterwards', async ({ page }) => {
    const account = await seedStaffAccount()
    await login(page, account)
    await visit(page, '/dashboard')
    await page.locator('[data-testid="account-menu-trigger"]').click()
    await button(page, 'Sign out').click()
    await expectPath(page, '/login')
    await page.goto('/dashboard')
    await expectPath(page, '/login')
  })
})
