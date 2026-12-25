// From cypress/e2e/growth/automation-autosave.cy.ts.
import type { Page, Request } from '@playwright/test'
import { seedStaffAccount, task, type StaffAccount } from '../support/tasks'
import { expect, expectPath, login, pathname, test, text, visit } from '../support/test'

interface Step {
  id: string
  action_type: string
  position: number
  config: Record<string, any>
}

const status = (page: Page) => page.locator('[data-test="save-status"]')
const tagInput = (page: Page) => page.locator('[data-test="tag-input"]')
const expectState = (page: Page, state: string) => expect(status(page)).toHaveAttribute('data-state', state, { timeout: 15_000 })

/** Everything on screen is written (cypress/support/autoSave.ts says why the turn of the event loop). */
async function saved(page: Page) {
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)))
  await expectState(page, 'saved')
}

const steps = (ruleId: string) => task<Step[]>('auto:actionsForRule', { ruleId })
const storedTags = async (ruleId: string) => (await steps(ruleId)).filter((s) => s.action_type === 'tag').map((s) => s.config.tag)
const isEnabled = async (ruleId: string) => (await task<{ enabled: boolean }>('auto:ruleRow', { ruleId })).enabled

test.describe('Automation auto-save', () => {
  let account: StaffAccount

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/whatsapp/templates*', (route) => route.fulfill({ json: { templates: [] } }))
    account = await seedStaffAccount()
    await login(page, account)
  })
  test.afterEach(async () => {
    if (account) await task('auto:disableRules', { accountId: account.accountId })
  })

  const ruleWithTag = (enabled: boolean) =>
    task<{ id: string }>('auto:createFlowRule', {
      accountId: account.accountId,
      triggerEvent: 'appointment.completed',
      enabled,
      steps: [{ type: 'tag', config: { mode: 'add', tag: 'antes' } }],
    })

  async function selectTagStep(page: Page, stepId: string) {
    await page.locator('[data-test="canvas-fit"]').click()
    await page.locator(`[data-test="node-${stepId}"]`).click()
  }
  async function openTagStep(page: Page, ruleId: string) {
    const [step] = await steps(ruleId)
    await visit(page, `/automations/${ruleId}`)
    await selectTagStep(page, step!.id)
    await expect(tagInput(page)).toHaveValue(step!.config.tag)
    return step!
  }
  /** "Another tab": the same automation saved through the API meanwhile. */
  async function saveElsewhere(page: Page, ruleId: string, step: Step) {
    const rule = await task('auto:ruleRow', { ruleId })
    const response = await page.request.put(`/api/automations/${ruleId}`, {
      data: { rule, steps: [{ ...step, config: { mode: 'add', tag: 'otra-pestana' }, parent_id: null, branch: null }] },
    })
    expect(response.ok(), await response.text()).toBe(true)
  }

  test('saves a paused automation as it is edited, with nothing to press', async ({ page }) => {
    const rule = await ruleWithTag(false)
    await openTagStep(page, rule.id)
    await expect(page.locator('[data-test="save"]')).toHaveCount(0)
    await expect(page.locator('[data-test="save-bar"]')).toHaveCount(0)

    await tagInput(page).fill('despues')
    await expect(status(page)).toContainText('Saving')
    await saved(page)
    await expect(status(page)).toContainText('Saved')
    expect(await storedTags(rule.id)).toEqual(['despues'])
    // Saving is not switching on.
    expect(await isEnabled(rule.id)).toBe(false)
  })

  test('saves on leaving the field, without waiting for the timer', async ({ page }) => {
    const rule = await ruleWithTag(false)
    await openTagStep(page, rule.id)
    const put = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith(`/api/automations/${rule.id}`))
    await tagInput(page).fill('al-salir')
    await tagInput(page).blur()
    const left = Date.now()
    // Blur saves at once: well inside the typing delay.
    expect((await put).postDataJSON().steps[0].config.tag).toBe('al-salir')
    expect(Date.now() - left).toBeLessThan(1000)
    await saved(page)
  })

  test('never writes a half-made state of an automation that is on', async ({ page }) => {
    const rule = await ruleWithTag(true)
    await openTagStep(page, rule.id)
    // A new step, not filled in yet: on a live automation that is not saved.
    await page.locator('[data-test="insert-root-root-1"]').click()
    await page.locator('[data-test="add-step-tag"]').click()
    await expectState(page, 'held')
    await expect(status(page)).toContainText('something is missing')
    expect(await storedTags(rule.id)).toEqual(['antes'])

    // What is missing is one click away.
    await page.locator('[data-test="save-review"]').click()
    await expect(page.locator('[data-test="problems-list"]')).toContainText('A tag step has no tag')
    await page.locator('[data-test="problems-review"]').click()

    // Complete again: it saves, and stays on.
    await tagInput(page).fill('nuevo')
    await saved(page)
    expect(await storedTags(rule.id)).toEqual(['antes', 'nuevo'])
    expect(await isEnabled(rule.id)).toBe(true)
  })

  test('says when a save failed, and retries it', async ({ page }) => {
    const rule = await ruleWithTag(false)
    await openTagStep(page, rule.id)
    let failures = 0
    await page.route(`**/api/automations/${rule.id}`, (route) =>
      route.request().method() === 'PUT' && failures++ === 0 ? route.fulfill({ status: 500, json: { statusMessage: 'boom' } }) : route.fallback())
    await tagInput(page).fill('reintento')
    await expectState(page, 'error')
    await expect(status(page)).toContainText('Not saved')
    expect(await storedTags(rule.id)).toEqual(['antes'])

    await page.locator('[data-test="save-retry"]').click()
    await saved(page)
    expect(await storedTags(rule.id)).toEqual(['reintento'])
  })

  test('asks before leaving what could not be saved', async ({ page }) => {
    const rule = await ruleWithTag(false)
    await openTagStep(page, rule.id)
    await page.route(`**/api/automations/${rule.id}`, (route) => (route.request().method() === 'PUT' ? route.abort() : route.fallback()))
    await tagInput(page).fill('perdida')
    await expectState(page, 'error')
    await page.locator('[data-test="back"]').click()
    await expect(text(page, 'Leave without saving')).toBeVisible()
    await expectPath(page, `/automations/${rule.id}`)
  })

  test('refuses to write over a copy saved elsewhere, and lets the person keep theirs', async ({ page }) => {
    const rule = await ruleWithTag(false)
    await saveElsewhere(page, rule.id, await openTagStep(page, rule.id))

    await tagInput(page).fill('esta-pestana')
    await expectState(page, 'conflict')
    await expect(status(page)).toContainText('another tab')
    expect(await storedTags(rule.id)).toEqual(['otra-pestana'])
    // Nothing more is written while it is unresolved.
    await tagInput(page).press('End')
    await tagInput(page).pressSequentially('-mas')
    await tagInput(page).blur()
    await expectState(page, 'conflict')
    expect(await storedTags(rule.id)).toEqual(['otra-pestana'])

    // Keep mine: written over it, on purpose.
    await page.locator('[data-test="conflict-keep"]').click()
    await saved(page)
    expect(await storedTags(rule.id)).toEqual(['esta-pestana-mas'])
  })

  test('loads the other copy when the person chooses it', async ({ page }) => {
    const rule = await ruleWithTag(false)
    const step = await openTagStep(page, rule.id)
    await saveElsewhere(page, rule.id, step)

    await tagInput(page).fill('esta-pestana')
    await expectState(page, 'conflict')
    await page.locator('[data-test="conflict-reload"]').click()
    await saved(page)
    await selectTagStep(page, step.id)
    await expect(tagInput(page)).toHaveValue('otra-pestana')
    expect(await storedTags(rule.id)).toEqual(['otra-pestana'])
  })

  test('creates a new automation with its first change, not by opening one', async ({ page }) => {
    const creates: Request[] = []
    page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/automations') creates.push(r) })
    await visit(page, '/automations/new')
    const name = page.locator('[data-test="automation-name"]')
    await expect(name).toBeVisible({ timeout: 15_000 })
    await expect(status(page)).toContainText('Saves as you edit')
    // Opened and left alone: nothing is created.
    await page.waitForTimeout(2500)
    expect(creates).toHaveLength(0)

    await name.fill('Creada al escribir')
    await saved(page)
    expect(creates).toHaveLength(1)
    await expectPath(page, /^\/automations\/[0-9a-f-]{36}$/)
    // Still the page being typed in, not a reload of it.
    await expect(name).toHaveValue('Creada al escribir')
    await name.press('End')
    await name.pressSequentially(' y renombrada')
    await saved(page)
    const row = await task<{ name: string; enabled: boolean }>('auto:ruleRow', { ruleId: pathname(page).split('/').pop() })
    expect(row.name).toBe('Creada al escribir y renombrada')
    expect(row.enabled).toBe(false)
    expect(creates).toHaveLength(1)
  })
})
