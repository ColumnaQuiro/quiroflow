import { trackInput } from '../../utils/motion'
import { registerMotionDirectives } from '../../utils/motionDirectives'

// The staff and patient app draws the same shared components as the web, so
// it registers the same directives (the web does it in plugins/motion.ts).
export default defineNuxtPlugin((nuxtApp) => {
  registerMotionDirectives(nuxtApp.vueApp)
  trackInput()
})
