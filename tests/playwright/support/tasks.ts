// The seeding functions the Cypress specs call through cy.task, called
// directly: a Playwright test already runs in Node.
import { automationTasks } from '../../../cypress/support/tasks/automations'
import { dbTasks } from '../../../cypress/support/tasks/db'

export interface StaffAccount {
  email: string
  password: string
  userId: string
  accountId: string
  accountSlug: string
  accountName: string
  clinicId: string
  teamMemberId: string
}

// The tasks write with the service role, so anything but a local stack is
// refused rather than seeded (as in tests/api/support/cy.ts).
const host = new URL(process.env.NUXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321').hostname
if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`The browser tests only run against a local Supabase, not ${host}`)

const tasks = { ...dbTasks, ...automationTasks } as unknown as Record<string, (arg?: unknown) => Promise<unknown>>

export async function task<T = any>(name: string, arg?: unknown): Promise<T> {
  const fn = tasks[name]
  if (!fn) throw new Error(`'${name}' is not a task`)
  return (await fn(arg)) as T
}

/** cy.seedStaffAccount with its defaults: a new clinic with the Growth add-on. */
export async function seedStaffAccount(): Promise<StaffAccount> {
  const stamp = `${Date.now()}-${process.pid}-${Math.floor(Math.random() * 100000)}`
  const account = await task<StaffAccount>('db:createStaffAccount', {
    email: `owner-${stamp}@example.test`,
    password: 'Test1234!',
    accountName: `Test Clinic ${stamp}`,
    clinicName: 'Main Location',
    ownerName: 'Test Owner',
  })
  await task('db:setGrowthAddon', { accountId: account.accountId, enabled: true })
  return account
}

export async function seedPatient(account: StaffAccount, firstName: string, lastName: string) {
  return await task<{ id: string }>('db:createPatient', { accountId: account.accountId, clinicId: account.clinicId, firstName, lastName })
}
