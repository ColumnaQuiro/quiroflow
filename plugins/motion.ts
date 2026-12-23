import { trackInput } from '../utils/motion'
import { registerMotionDirectives } from '../utils/motionDirectives'

// On the server too, so SSR resolves the directives (they draw nothing there).
export default defineNuxtPlugin((nuxtApp) => {
  registerMotionDirectives(nuxtApp.vueApp)
  if (import.meta.client) trackInput()
})
