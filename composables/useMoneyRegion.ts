import type { AccountRegion } from '../utils/money'

// The region whose currency the amounts on screen are in (utils/money.ts),
// for whoever is looking: the staff member's account, the patient's clinic in
// the portal and the app, the clinic whose booking page is open.
// plugins/money-currency.ts hands it to formatMoney. Each of those sets it
// when it learns the account; until then, and for anything older that does not
// say, it is Europe.
//
// useState, not a module variable, so on the server each page being rendered
// has its own.
export const MONEY_REGION_STATE_KEY = 'money-region'

export function useMoneyRegion() {
  return useState<AccountRegion>(MONEY_REGION_STATE_KEY, () => 'eu')
}
