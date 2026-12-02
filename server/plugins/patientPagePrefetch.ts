// Nuxt prefetches every chunk the entry can import dynamically, and the
// layouts are among them -- so the HTML of EVERY page, the booking page
// included, carried ~50 prefetch hints for the staff shell (sidebar, command
// palette, cash-shift modal and what they import): ~130 KB gzipped fetched on
// a patient's phone, usually on mobile data, for screens they will never
// open. These pages are opened from a link a clinic sent or published, by
// someone with no staff session, and are the whole visit; a patient who does
// go further (the booking page's own payment step) loads that chunk on
// demand. Staff pages keep their prefetches.
//
// A Nitro hook on the finished HTML, not a Nuxt plugin on the head tags. Since
// Nuxt 4 (`experimental.deferPrefetchHints`, on by default) the hints are not
// head tags at all: the renderer writes them as a string beside the head, in
// an inert <template data-nuxt-prefetch> that a client plugin turns on once
// the page has loaded. A filter on unhead's resolved tags, which is what this
// used to be, never saw them. Plain <link rel="prefetch"> tags are removed
// too, for when that option is off.
const PATIENT_PAGE = /^\/(book|regalo|valorar|aprende|unsubscribe|doc|check-in|waitlist|photo-upload)\/[^/]+|^\/payment-done(\/|$)/
const PREFETCH_HINTS = /<template data-nuxt-prefetch>[\s\S]*?<\/template>|<link\b[^>]*\brel="prefetch"[^>]*>/g

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:html', (html, { event }) => {
    if (!PATIENT_PAGE.test(event.path.split('?')[0]!)) return
    html.head = html.head.map((chunk) => chunk.replace(PREFETCH_HINTS, ''))
  })
})
