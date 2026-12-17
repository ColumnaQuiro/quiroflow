// The oldest mobile app version allowed to run, for the app's update gate
// (mobile/composables/useUpdateGate.ts). Public: it is asked before anyone
// signs in, and says nothing a store listing does not.
//
// Set with NUXT_MOBILE_MIN_VERSION. null means no minimum.
export default defineEventHandler((event) => {
  // Short, so raising it reaches phones within minutes, not a day.
  setHeader(event, 'Cache-Control', 'public, max-age=300')
  const minVersion = String(useRuntimeConfig(event).mobileMinVersion ?? '').trim()
  return { minVersion: minVersion || null }
})
