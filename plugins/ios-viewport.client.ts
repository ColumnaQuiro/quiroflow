// The inline script in nuxt.config.ts adds maximum-scale=1 to the viewport on
// iOS before the first paint. When the app starts, Nuxt writes the head again
// from what the server sent, which does not have it, so an iPhone was back to
// zooming into every field a moment after the page loaded. Declaring the tag
// as the script left it makes it part of what Nuxt writes.
export default defineNuxtPlugin(() => {
  const content = document.querySelector<HTMLMetaElement>('meta[name=viewport]')?.content
  if (content?.includes('maximum-scale')) useHead({ meta: [{ name: 'viewport', content }] })
})
