// The device's privacy mode, before the first screen is drawn: a reload at
// the desk must not flash every name before hiding them (useAppPrivacy).
export default defineNuxtPlugin((nuxtApp) => {
  const { privacy, initPrivacy } = useAppPrivacy()
  if (initPrivacy()) nuxtApp.hook('app:mounted', () => {
    privacy.value = true
  })
})
