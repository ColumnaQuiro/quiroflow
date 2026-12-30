// Whether the clinic on screen pays IVA on its QuiroFlow subscription. True
// until /api/billing/billing-info says otherwise, which it does for a clinic
// in the Canaries (utils/subscriptionTax.ts). plugins/money-currency.ts hands
// it to withIva() and withoutIva().
//
// useState, not a module variable, so on the server each page being rendered
// has its own.
export const SUBSCRIPTION_IVA_STATE_KEY = 'subscription-iva'

export function useSubscriptionIva() {
  return useState<boolean>(SUBSCRIPTION_IVA_STATE_KEY, () => true)
}
