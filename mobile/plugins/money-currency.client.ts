// The app's half of plugins/money-currency.ts: formatMoney (utils/money.ts)
// writes amounts in the currency of the account or clinic the app is showing,
// which useMoneyRegion() holds once the staff context or the patient's extras
// have loaded. The app only runs in the device, so there is no server half.
export default defineNuxtPlugin(() => {
  const region = useMoneyRegion()
  setMoneyCurrencyResolver(() => currencyForRegion(region.value))
})
