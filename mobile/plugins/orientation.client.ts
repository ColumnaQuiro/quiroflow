import { Capacitor } from '@capacitor/core'
import { ScreenOrientation } from '@capacitor/screen-orientation'

// On a phone the app stays upright everywhere except the agenda, which may be
// turned on its side for a wider day (pages/calendar/index.vue lays itself
// out for the short screen). Tablets and iPads rotate freely, as before.
//
// iOS: Info.plist has to ALLOW landscape on iPhone, because unlock() returns
// to what the plist lists; this plugin is what keeps every other screen
// upright (and AppDelegate makes presented native screens, the camera or a
// file picker, follow the same lock). Android had no lock at all before this,
// so every screen used to rotate. Both respect the phone's own rotation lock.
const AGENDA = '/calendar'

export default defineNuxtPlugin(() => {
  if (!Capacitor.isNativePlatform()) return
  // The screen's shorter side in CSS px, however it is held: under 600 is a
  // phone. A tablet is left alone.
  if (Math.min(window.screen.width, window.screen.height) >= 600) return

  let applied: 'portrait' | 'free' | null = null
  const apply = (path: string) => {
    const want = path.replace(/\/+$/, '') === AGENDA ? 'free' : 'portrait'
    if (want === applied) return
    applied = want
    const done = want === 'free' ? ScreenOrientation.unlock() : ScreenOrientation.lock({ orientation: 'portrait' })
    // Try again on the next navigation rather than believe a lock that failed.
    done.catch(() => {
      applied = null
    })
  }

  const router = useRouter()
  apply(router.currentRoute.value.path)
  router.afterEach((to) => apply(to.path))
})
