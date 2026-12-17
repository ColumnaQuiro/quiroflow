import type { SupabaseClient } from '@supabase/supabase-js'
import { accountRegion, currencyForRegion, type AccountRegion, type MoneyCurrency } from '~/utils/money'

// The currency an account's money is in (accounts.region: euros, or dollars for
// a US clinic), for server code. A screen's formatMoney finds it by itself
// (plugins/money-currency.ts); the server answers for every account at once,
// so anything it writes or charges -- a PDF, a WhatsApp, an email, a Stripe
// payment -- asks here and passes the currency along:
//
//   const currency = await accountCurrency(db, accountId)
//   formatMoney(cents, { currency })
//   stripe.paymentIntents.create({ currency: stripeCurrency(currency), ... })
//
// A failed read is euros, which is what every account was before regions.
export async function accountCurrency(db: SupabaseClient<any>, accountId: string): Promise<MoneyCurrency> {
  const { data } = await db.from('accounts').select('region').eq('id', accountId).maybeSingle()
  return currencyForRegion((data as { region?: string | null } | null)?.region)
}

// The region an account is in ('eu', or 'us' for a clinic in the United
// States), for server code writing dates and times for one account: a US
// clinic's patients read "12/17/2026" and "2:30 PM". A screen knows its region
// (screenRegion); the server does not, so it asks here and passes it along,
// e.g. regionalLocale(locale, region) and clockHourOptions(region). A failed
// read is Europe, which is what every account was before regions.
export async function accountRegionOf(db: SupabaseClient<any>, accountId: string): Promise<AccountRegion> {
  const { data } = await db.from('accounts').select('region').eq('id', accountId).maybeSingle()
  return accountRegion((data as { region?: string | null } | null)?.region)
}

// The currency a Stripe payment was actually made in ('eur', 'usd'), for
// writing what came in: the payment says it itself, so nothing is looked up.
export function stripeMoneyCurrency(code: string | null | undefined): MoneyCurrency {
  return code?.toLowerCase() === 'usd' ? 'USD' : 'EUR'
}
