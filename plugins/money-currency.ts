import { getCurrentInstance } from 'vue'
import type { NuxtApp } from '#app'
import type { MoneyCurrency } from '~/utils/money'

// Tells formatMoney (utils/money.ts) which currency the amounts on screen are
// in, so the ~460 places that write an amount need not each be told. The
// region comes from useMoneyRegion(), which the account store, the patient
// app's extras and the booking page set as they load.
//
// In the browser there is one viewer, so the resolver reads that state. On the
// server one process renders pages for many accounts at once, so the resolver
// remembers nobody: it finds the page being rendered through the current
// component and reads that request's state. Outside a render it answers euros,
// and server code passes the currency itself (server/utils/accountMoney.ts).
export default defineNuxtPlugin(() => {
  if (import.meta.client) {
    const region = useMoneyRegion()
    setMoneyCurrencyResolver(() => currencyForRegion(region.value))
    return
  }
  setMoneyCurrencyResolver(() => {
    const nuxtApp = (getCurrentInstance()?.appContext.app as { $nuxt?: NuxtApp } | undefined)?.$nuxt
    // runWithContext is typed as maybe-async; with a synchronous function it
    // returns the value itself.
    return nuxtApp ? (nuxtApp.runWithContext(() => currencyForRegion(useMoneyRegion().value)) as MoneyCurrency) : 'EUR'
  })
})
