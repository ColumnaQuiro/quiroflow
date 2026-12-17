#!/usr/bin/env node
// Gives every QuiroFlow price in Stripe a dollar amount, for clinics in the
// United States (accounts.region = 'us').
//
// The prices stay the same Stripe objects; each gets a `usd` entry in its
// currency_options. A US clinic's Checkout asks for `currency: 'usd'`
// (server/api/billing/subscribe.post.ts), and Stripe then charges that entry.
// Nothing changes for a clinic in euros.
//
// The amounts are the ones the screens show, worked out the same way as
// utils/billing.ts planPriceIn: euros x USD_PER_EUR, rounded up to the whole
// dollar, per month. A yearly price is twelve of those monthly figures, so the
// total a US clinic is shown is the total it is charged. Change USD_PER_EUR
// there and here together.
//
// Reads the price ids from the database (plans and addons) and talks to the
// platform-billing Stripe account:
//
//   SUPABASE_DB_URL=postgresql://... \
//   NUXT_STRIPE_PLATFORM_BILLING_SECRET_KEY=sk_... \
//   node scripts/stripe-usd-prices.mjs            # shows what it would do
//   node scripts/stripe-usd-prices.mjs --apply    # writes it
//
// Running it again is safe: a price that already has the right dollar amount
// is left alone.

import { execFileSync } from 'node:child_process'
import Stripe from 'stripe'

const USD_PER_EUR = 1.07
const apply = process.argv.includes('--apply')

const dbUrl = process.env.SUPABASE_DB_URL
const key = process.env.NUXT_STRIPE_PLATFORM_BILLING_SECRET_KEY
if (!dbUrl || !key) {
  console.error('Set SUPABASE_DB_URL and NUXT_STRIPE_PLATFORM_BILLING_SECRET_KEY.')
  process.exit(1)
}

function usdCents(eurCents) {
  return Math.ceil((eurCents * USD_PER_EUR) / 100) * 100
}

const sql = `
  select unnest(array[stripe_monthly_price_id, stripe_annual_price_id, stripe_extra_professional_monthly_price_id,
                      stripe_extra_professional_annual_price_id, stripe_extra_clinic_monthly_price_id, stripe_extra_clinic_annual_price_id])
  from plans
  union
  select unnest(array[stripe_monthly_price_id, stripe_annual_price_id]) from addons`
const ids = [
  ...new Set(
    execFileSync('psql', [dbUrl, '-At', '-c', sql], { encoding: 'utf8' })
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
  ),
]

const stripe = new Stripe(key)
let changed = 0
for (const id of ids) {
  const price = await stripe.prices.retrieve(id, { expand: ['currency_options'] })
  if (price.currency !== 'eur' || price.unit_amount == null || price.billing_scheme !== 'per_unit') {
    console.log(`skip ${id}: ${price.currency}, ${price.billing_scheme}${price.unit_amount == null ? ', no unit amount' : ''}`)
    continue
  }
  const yearly = price.recurring?.interval === 'year'
  const months = yearly ? 12 * (price.recurring?.interval_count ?? 1) : 1
  const target = usdCents(price.unit_amount / months) * months
  const current = price.currency_options?.usd?.unit_amount ?? null
  const label = `${id} (${price.nickname ?? price.product}) ${price.unit_amount / 100} EUR/${yearly ? 'year' : 'month'}`
  if (current === target) {
    console.log(`ok   ${label} = ${target / 100} USD`)
    continue
  }
  console.log(`${apply ? 'set ' : 'would set'} ${label} -> ${target / 100} USD${current === null ? '' : ` (was ${current / 100})`}`)
  // Same tax treatment as the euro amount (QuiroFlow's prices are ex-tax).
  const taxBehavior = price.tax_behavior && price.tax_behavior !== 'unspecified' ? { tax_behavior: price.tax_behavior } : {}
  if (apply) await stripe.prices.update(id, { currency_options: { usd: { unit_amount: target, ...taxBehavior } } })
  changed++
}
console.log(apply ? `${changed} price(s) updated.` : `${changed} price(s) to update. Run with --apply to write them.`)
