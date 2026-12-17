import { App } from '@capacitor/app'

// When the app opens and each time it returns to the front
// (composables/useUpdateGate.ts). Not awaited: the check never holds up start.
export default defineNuxtPlugin(() => {
  void checkUpdateGate()
  App.addListener('resume', () => { void checkUpdateGate() }).catch(() => {})
})
