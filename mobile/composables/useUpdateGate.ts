// "Update QuiroFlow": a version older than the one the server names
// (/api/mobile/min-version, set with NUXT_MOBILE_MIN_VERSION) is stopped with
// a screen that only offers the store (components/AppUpdateRequired.vue).
//
// Until this existed an installed copy ran forever, whatever had changed
// behind it, and there was no way to tell people to update other than asking
// each clinic. It matters most once: when the backend moves off Supabase,
// copies built before the app spoke to api.quiroflow.com keep talking to the
// old server, so they are stopped rather than left quietly showing stale data.
// (Those very copies predate this gate too, which is why it ships well ahead
// of the move.)
//
// Asked when the app opens and each time it comes back to the front, so a
// minimum raised while the app sits in the background still lands. Anything
// that fails -- no network, the route missing, a version it cannot read --
// lets the app run: being wrongly locked out is worse than running an old copy.
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'

export const updateRequired = ref(false)

export async function checkUpdateGate(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    const apiBase = useRuntimeConfig().public.apiBase as string
    const [{ version }, { minVersion }] = await Promise.all([
      App.getInfo(),
      $fetch<{ minVersion: string | null }>(`${apiBase}/api/mobile/min-version`, { timeout: 8000 }),
    ])
    updateRequired.value = !!minVersion && isAppVersionBelow(version, minVersion)
  } catch {
    // Fail open (see above). An earlier answer stands until a later one.
  }
}
