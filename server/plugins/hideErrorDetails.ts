// Keeps the details of an error nobody meant to show out of the response.
//
// When a page, plugin or route middleware throws something that is not an
// HTTP error during server rendering, Nuxt 3 wraps it with createError and
// treats the result as one the app raised on purpose: in production its
// `message` and `data` go to the browser, in the error page's payload
// (__NUXT_DATA__) and in JSON error responses. For a failed $fetch that is the
// URL requested, query string included, and the upstream response body; for a
// driver error, whatever its message names. This is GHSA-96x6-fvhx-49hg.
//
// Nuxt fixed it in 4.6.4 by marking such errors `unhandled`, so they reach the
// client as a bare "Server Error" with their status. Nuxt 3 is end of life and
// will not get the fix, so this is the advisory's own workaround: an error
// whose cause is a plain Error (not an h3/Nuxt error) was wrapped, not raised
// deliberately, so it gets the same treatment. Remove this file once the app
// is on Nuxt 4.6.4 or later.
//
// What is NOT hidden: createError({ statusCode, statusMessage, data }) raised
// on purpose (its cause is the options object, not an Error), and errors that
// useFetch / useAsyncData return, which are part of the payload by design. The
// full message still reaches the server log and Sentry: only `unhandled` and
// `data` change, never `message`.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('error', (error) => {
    const cause = (error as { cause?: unknown }).cause
    if (cause instanceof Error && !(cause.constructor as { __h3_error__?: boolean }).__h3_error__) {
      Object.assign(error, { unhandled: true, data: undefined })
    }
  })
})
