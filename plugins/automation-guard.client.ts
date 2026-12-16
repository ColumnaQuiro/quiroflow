// A free trial driven by an automated browser is signed out.
//
// The trial cannot export, call the API or connect an assistant
// (dataExportBlocked in utils/billing.ts), so what is left for somebody using
// it as a migration bridge is a robot reading the screens one by one. The
// off-the-shelf ones -- Selenium, Puppeteer, Playwright, and the scraping
// services built on them -- announce themselves with navigator.webdriver,
// which the W3C WebDriver spec requires them to set, and no person's browser
// sets it.
//
// This is friction, not a wall: a determined scraper can hide the flag, and
// a person can always read what the screen shows. It stops the cheap version,
// which is most of them. Paying and comped clinics are never affected -- an
// integration they build on a browser is theirs to run.
//
// Not applied to Cypress (our own end-to-end suite sets the flag) or to a
// local development host.
export default defineNuxtPlugin(() => {
  if (!driven()) return
  const store = useAccountStore()
  const supabase = useSupabaseClient()
  let done = false
  watch(
    () => store.loaded && store.exportsBlocked,
    async (blocked) => {
      if (!blocked || done) return
      done = true
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
      window.location.replace('/login?automated=1')
    },
    { immediate: true },
  )
})

function driven(): boolean {
  if ((window as Window & { Cypress?: unknown }).Cypress) return false
  const host = window.location.hostname
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost')) return false
  return navigator.webdriver === true
}
