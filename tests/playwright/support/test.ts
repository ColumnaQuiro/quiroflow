import { test as base, expect, type Locator, type Page } from '@playwright/test'

export { expect }

export const test = base.extend({
  page: async ({ page }, use) => {
    // What cypress/support/e2e.ts sets for every spec: a click on a visit
    // opens its full panel.
    await page.addInitScript(() => {
      try {
        if (localStorage.getItem('quiroflow-calendar-click-opens-panel') === null) localStorage.setItem('quiroflow-calendar-click-opens-panel', '1')
      } catch {
        // Storage blocked: the app's own default stands.
      }
    })
    // An uncaught error on the page fails the test, as Cypress has it, with
    // the same one exception.
    const errors: string[] = []
    page.on('pageerror', (error) => {
      if (!/ResizeObserver loop/.test(error.message)) errors.push(error.stack ?? error.message)
    })
    await use(page)
    expect(errors, 'uncaught errors on the page').toEqual([])
  },
})

/** Until Vue has attached its handlers: a click before that does nothing. */
export async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const nuxt = (document.querySelector('#__nuxt') as any)?.__vue_app__?.$nuxt
    return !!nuxt && nuxt.isHydrating === false
  })
}

export async function visit(page: Page, url: string) {
  await page.goto(url)
  await hydrated(page)
}

/**
 * Signs in through the app's own Supabase client on /login: what cy.login
 * does, so that the two suites pay the same for it.
 */
export async function login(page: Page, { email, password }: { email: string; password: string }) {
  await visit(page, '/login')
  const error = await page.evaluate(
    async (credentials) => {
      const { client } = (document.querySelector('#__nuxt') as any).__vue_app__.$nuxt.$supabase
      const result = await client.auth.signInWithPassword(credentials)
      return result.error?.message ?? null
    },
    { email, password },
  )
  if (error) throw new Error(`login(${email}) failed: ${error}`)
  expect((await page.context().cookies()).some((c) => c.name.includes('auth-token')), 'Supabase auth cookie').toBe(true)
}

type Scope = Page | Locator

/** The first button with this text, as cy.contains('button', text) finds it. */
export const button = (scope: Scope, text: string) => scope.locator('button', { hasText: text }).first()

/** The first visible element with this text. */
export const text = (scope: Scope, value: string | RegExp) => scope.getByText(value).filter({ visible: true }).first()

export const pathname = (page: Page) => new URL(page.url()).pathname

export async function expectPath(page: Page, path: string | RegExp) {
  await expect.poll(() => pathname(page), { timeout: 15_000 }).toMatch(typeof path === 'string' ? new RegExp(`^${path}$`) : path)
}
