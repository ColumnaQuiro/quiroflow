import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { CANARY_INVOICE_FOOTER, billedToCanaries } from '~/utils/subscriptionTax'
import { accountCurrency } from '~/server/utils/accountMoney'

// A clinic in the Canaries is billed without IVA and with the reverse-charge
// wording (utils/subscriptionTax.ts says why). Both hang from the Stripe
// CUSTOMER rather than from each charge: with tax_exempt 'reverse' Stripe
// works out no tax on any invoice of theirs, whatever tax rates the
// subscription or a line carries, and prints that it is a reverse charge. So
// the checkout, plan changes, previews and the receptionist's extra replies
// all follow without each having to know.

/** Marks a customer this file made exempt, so it never undoes one set by hand. */
const TERRITORY = 'canarias'

const CANARY_CUSTOMER = {
  tax_exempt: 'reverse',
  invoice_settings: { footer: CANARY_INVOICE_FOOTER },
} as const

async function accountClinics(db: SupabaseClient<Database>, accountId: string) {
  const { data, error } = await db.from('clinics').select('country, address, timezone').eq('account_id', accountId).is('archived_at', null)
  if (error) throw error
  return data ?? []
}

/** Brings an existing customer's tax status in line with where it is. Writes only on a difference. */
export async function syncCustomerTax(stripe: Stripe, db: SupabaseClient<Database>, accountId: string, customerId: string): Promise<void> {
  // A clinic billed in dollars pays no IVA for its own reason (subscribe.post.ts).
  if ((await accountCurrency(db, accountId)) === 'USD') return
  const customer = await stripe.customers.retrieve(customerId)
  if (customer.deleted) return

  const canary = billedToCanaries(
    { country: customer.address?.country, postalCode: customer.address?.postal_code },
    await accountClinics(db, accountId),
  )
  const marked = customer.metadata?.tax_territory === TERRITORY
  if (canary) {
    if (marked && customer.tax_exempt === 'reverse' && customer.invoice_settings?.footer === CANARY_INVOICE_FOOTER) return
    await stripe.customers.update(customerId, { ...CANARY_CUSTOMER, metadata: { tax_territory: TERRITORY } })
  } else if (marked) {
    // Billed from the peninsula after all: back to paying IVA.
    await stripe.customers.update(customerId, { tax_exempt: 'none', invoice_settings: { footer: '' }, metadata: { tax_territory: '' } })
  }
}

/** Whether the subscription page should speak of IVA to this account. */
export async function paysSubscriptionIva(db: SupabaseClient<Database>, accountId: string, customer: Stripe.Customer | null): Promise<boolean> {
  if (customer?.tax_exempt === 'reverse') return false
  return !billedToCanaries({ country: customer?.address?.country, postalCode: customer?.address?.postal_code }, await accountClinics(db, accountId))
}

/**
 * The customer a Checkout is to use, or null to let Checkout create it.
 *
 * A clinic in the Canaries needs its customer made first: without a trial
 * left, the first invoice is issued the moment Checkout completes, and a
 * customer Checkout has just created would get it with 21 % IVA on it.
 */
export async function checkoutCustomer(
  stripe: Stripe,
  db: SupabaseClient<Database>,
  accountId: string,
  customerId: string | null | undefined,
  email: string | undefined,
  locale: string,
): Promise<string | null> {
  if (customerId) {
    await syncCustomerTax(stripe, db, accountId, customerId)
    return customerId
  }
  if ((await accountCurrency(db, accountId)) === 'USD') return null
  if (!billedToCanaries(null, await accountClinics(db, accountId))) return null
  const customer = await stripe.customers.create({
    ...CANARY_CUSTOMER,
    ...(email ? { email } : {}),
    // As Checkout does for the customers it creates: the language of the invoices.
    preferred_locales: [locale],
    metadata: { account_id: accountId, tax_territory: TERRITORY },
  })
  return customer.id
}
