// From cypress/e2e/growth/growth-leads-phone.cy.ts.
import { seedStaffAccount, task } from '../support/tasks'
import { expect, hydrated, login, test, visit } from '../support/test'

test.describe('Leads on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test.beforeEach(async ({ page }) => {
    const account = await seedStaffAccount()
    const lead = (fullName: string, stage: string, extra = {}) => task('db:createLead', { accountId: account.accountId, fullName, stage, ...extra })
    await lead('Nerea Nueva', 'new', { source: 'Meta Ads' })
    await lead('Nico Nuevo', 'new', { aiHandling: true })
    await lead('Carla Contactada', 'contacted')
    await lead('Rita Reservada', 'booked')
    await login(page, account)
    await visit(page, '/growth/leads?growth=1')
  })

  test('shows one stage at a time, lists every lead under All, and finds them by search', async ({ page }) => {
    const card = (stage: string, name: string) => page.locator(`[data-test=leads-pane-${stage}] [data-test=lead-phone-card]`, { hasText: name })
    await expect(page.locator('[data-test=leads-phone-header]')).toBeVisible()
    await expect(page.locator('[data-test="lead-column-new"]')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

    // It opens on new leads, the stage that needs someone.
    await expect(page.locator('[data-test=leads-stage-new]')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('[data-test=leads-stage-new]')).toContainText('2')
    await expect(card('new', 'Nerea Nueva')).toBeVisible()
    await expect(card('new', 'Nico Nuevo')).toBeVisible()
    await expect(card('new', 'Nico Nuevo')).not.toContainText('AI handling')

    // A chip brings its stage into view.
    await page.locator('[data-test=leads-stage-contacted]').click()
    await expect(page.locator('[data-test=leads-stage-contacted]')).toHaveAttribute('aria-selected', 'true')
    await expect(card('contacted', 'Carla Contactada')).toBeVisible()

    // All is the table, as a list a phone can read.
    await page.locator('[data-test=leads-stage-all]').click()
    const rows = page.locator('[data-test=leads-pane-all] [data-test=lead-row]')
    await expect(rows).toHaveCount(4)
    await expect(rows.filter({ hasText: 'Rita Reservada' })).toBeVisible()
    await expect(rows.filter({ hasText: 'Rita Reservada' })).toContainText('Booked')

    // Search runs on the server, and the chips count what it found.
    await page.locator('[data-test=leads-phone-search-toggle]').click()
    await expect(page.locator('[data-test=leads-phone-search]')).toBeFocused()
    await page.locator('[data-test=leads-phone-search]').fill('Carla')
    await expect(page.locator('[data-test=leads-stage-all]')).toContainText('1')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Carla Contactada')
  })

  test('moves a lead to another stage without dragging, and it stays moved', async ({ page }) => {
    await page.locator('[data-test=leads-pane-new] [data-test=lead-phone-card]', { hasText: 'Nerea Nueva' }).locator('[data-test=lead-move]').click()
    await expect(page.locator('[data-test=lead-move-sheet]')).toBeVisible()
    await expect(page.locator('[data-test=lead-move-to-new]')).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('[data-test=lead-move-to-new]')).toBeDisabled()
    await page.locator('[data-test=lead-move-to-qualified]').click()
    await expect(page.locator('[data-test=lead-move-sheet]')).toHaveCount(0)

    await expect(page.locator('[data-test=leads-stage-new]')).toContainText('1')
    await expect(page.locator('[data-test=leads-stage-qualified]')).toContainText('1')
    await expect(page.locator('[data-test=leads-pane-new]').getByText('Nerea Nueva')).toHaveCount(0)

    await page.reload()
    await hydrated(page)
    await expect(page.locator('[data-test=leads-stage-qualified]')).toContainText('1')
    await page.locator('[data-test=leads-stage-qualified]').click()
    await expect(page.locator('[data-test=leads-pane-qualified] [data-test=lead-phone-card]', { hasText: 'Nerea Nueva' })).toBeVisible()
  })

  test('adds a lead by hand, and the drawer moves it and keeps its actions on one row', async ({ page }) => {
    await expect(page.locator('[data-cy=sidebar]')).toHaveAttribute('data-ready', 'true')
    await expect(page.locator('[data-test=lead-phone-card]', { hasText: 'Nerea Nueva' }).first()).toBeVisible()

    await page.locator('[data-test=leads-phone-header] [data-test=leads-add]').click()
    await expect(page.locator('[data-test=add-lead-dialog]')).toBeVisible()
    await expect(page.locator('[data-test=add-lead-name]')).toBeFocused()
    await page.locator('[data-test=add-lead-name]').fill('Pablo Puerta')
    await page.locator('[data-test=add-lead-phone]').fill('600111222')
    await page.locator('[data-test=add-lead-channel]').selectOption('walk_in')
    await page.locator('[data-test=add-lead-save]').click()

    // The new lead opens straight away, in its stage.
    const drawer = page.locator('[data-test=lead-drawer]')
    await expect(drawer).toBeVisible()
    await expect(drawer).toContainText('Pablo Puerta')
    await expect(page.locator('[data-test=lead-stage]')).toContainText('New lead')
    await page.locator('[data-test=lead-stage]').click()
    await expect(page.locator('[data-test=lead-move-sheet]')).toBeVisible()
    await page.locator('[data-test=lead-move-to-contacted]').click()
    await expect(page.locator('[data-test=lead-stage]')).toContainText('Contacted')

    // Message, Call, Book and Convert share one row at this width.
    const top = async (name: string) => (await page.locator(`[data-test=${name}]`).boundingBox())!.y
    await expect.poll(async () => Math.abs((await top('convert-lead')) - (await top('lead-message')))).toBeLessThan(4)
    await expect(page.locator('[data-test=lead-call]')).toHaveAttribute('href', /tel:/)

    await drawer.locator('[data-cy=side-panel-close]').click()
    await expect(page.locator('[data-test=leads-stage-contacted]')).toContainText('2')
  })
})
