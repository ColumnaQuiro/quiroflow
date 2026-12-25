// From cypress/e2e/settings/branding.cy.ts.
import type { Page, Request } from '@playwright/test'
import { seedStaffAccount, task } from '../support/tasks'
import { expect, login, test, visit } from '../support/test'

interface Branding { name: string; color: string | null; logo_path: string | null; active: boolean }

const brandingFor = (slug: string, args: Record<string, unknown> = {}) =>
  task<{ error: string | null; data: Branding | null }>('db:callRpcAsAnon', { fn: 'get_clinic_branding', args: { p_slug: slug, ...args } })
const isAccountSave = (r: Request) => r.method() === 'PATCH' && r.url().includes('/rest/v1/accounts')
/** The next save of the account, once answered. */
const accountSave = (page: Page) => page.waitForResponse((r) => isAccountSave(r.request())).then((r) => r.request().postDataJSON())

test.describe('Settings > clinic brand', () => {
  test('sets the colour free in Online Booking, and gives the app nothing without the add-on', async ({ page }) => {
    const account = await seedStaffAccount()
    await login(page, account)
    await visit(page, '/settings/online-booking#aspecto')

    const saved = accountSave(page)
    await page.locator('[data-cy=booking-brand-preset-0f766e]').click()
    expect(await saved).toMatchObject({ patient_app_brand_color: '#0f766e' })
    await expect(page.locator('[data-cy=booking-brand-colour]')).toHaveValue('#0f766e')

    // Saved, and still nothing for a patient's phone to draw with.
    expect(await brandingFor(account.accountSlug)).toMatchObject({ error: null, data: null })

    // In the app's settings, Marca offers the plans instead of the fields.
    await visit(page, '/settings/app#marca')
    await expect(page.locator('[data-cy=app-brand]')).toHaveAttribute('data-active', 'false')
    await expect(page.locator('[data-cy=app-plan-brand-add]')).toContainText('15')
    await expect(page.locator('[data-cy=branding-name]')).toHaveCount(0)
  })

  test('edits the name in the app once the account has the add-on, and stops when it is locked', async ({ page }) => {
    const account = await seedStaffAccount()
    await task('db:updateRows', { table: 'accounts', values: { patient_app_brand_color: '#be123c' }, match: { id: account.accountId } })
    await task('db:updateRows', { table: 'subscriptions', values: { branding_addon: true }, match: { account_id: account.accountId } })

    await login(page, account)
    await visit(page, '/settings/app#marca')
    await expect(page.locator('[data-cy=app-brand]')).toHaveAttribute('data-active', 'true')
    await expect(page.locator('[data-cy=app-brand-status]')).toContainText('Your own brand')
    const saved = accountSave(page)
    await page.locator('[data-cy=branding-name]').fill('Clínica Demo')
    await page.locator('[data-cy=branding-name]').blur()
    expect(await saved).toMatchObject({ patient_app_brand_name: 'Clínica Demo' })
    await expect(page.locator('[data-cy=branding-preview-light] [data-cy=branding-preview-name]')).toHaveText('Clínica Demo')
    await expect(page.locator('[data-cy=branding-preview-light]')).toHaveAttribute('style', /--color-brand:/)

    const branding = await brandingFor(account.accountSlug)
    expect(branding.error).toBeNull()
    expect(branding.data).toMatchObject({ name: 'Clínica Demo', color: '#be123c', active: true })

    // A locked account keeps nothing it had bought.
    await task('db:setSubscriptionStatus', { accountId: account.accountId, status: 'locked' })
    expect((await brandingFor(account.accountSlug)).data).toBeNull()
  })

  test('falls back to the clinic name, and answers nothing for an unknown code', async () => {
    const account = await seedStaffAccount()
    await task('db:updateRows', { table: 'subscriptions', values: { branding_addon: true }, match: { account_id: account.accountId } })
    expect((await brandingFor(account.accountSlug)).data).toMatchObject({ name: account.accountName, color: null, active: true })
    expect(await brandingFor('no-such-clinic-code')).toMatchObject({ error: null, data: null })
    // A stranger asking for another clinic's preview gets what a patient gets.
    await task('db:updateRows', { table: 'subscriptions', values: { branding_addon: false }, match: { account_id: account.accountId } })
    expect((await brandingFor(account.accountSlug, { p_preview: true })).data).toBeNull()
  })

  test('refuses a colour that is not one', async ({ page }) => {
    const saves: Request[] = []
    page.on('request', (r) => { if (isAccountSave(r)) saves.push(r) })
    await login(page, await seedStaffAccount())
    await visit(page, '/settings/online-booking#aspecto')
    const colour = page.locator('[data-cy=booking-brand-colour]')
    await colour.fill('teal')
    await colour.blur()
    await expect(colour).toHaveAttribute('aria-invalid', 'true')
    expect(saves).toHaveLength(0)
  })
})
