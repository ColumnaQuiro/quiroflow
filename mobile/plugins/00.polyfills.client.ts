// Built-ins missing from Android System WebViews (and iOS WKWebViews) older
// than the code that now ships in the bundle. The build transpiles syntax
// but adds no polyfills for built-ins, and minSdk 26 (iOS 15.0) lets the app
// install on phones whose WebView was never updated.

// Object.hasOwn: Chrome 93, Safari 15.4.
//
// unhead 3 (Nuxt 4) calls it in walkPromises on every head render, so on an
// older WebView each render rejects with "Object.hasOwn is not a function"
// (QUIROFLOW-APP-7; seen on Play's pre-launch test devices from build 131,
// the first with Nuxt 4). Patched when this module is evaluated, not inside
// the plugin: the bundle imports its plugins before Nuxt creates the head,
// whereas a plugin body runs after the head plugin has already scheduled
// its first render.
if (typeof Object.hasOwn !== 'function') {
  Object.defineProperty(Object, 'hasOwn', {
    value: function hasOwn(target: object, key: PropertyKey): boolean {
      return Object.prototype.hasOwnProperty.call(Object(target), key)
    },
    writable: true,
    configurable: true,
  })
}

// Array.prototype.at: Chrome 92, Safari 15.4.
//
// Nuxt's own router plugin reads `from.matched.at(-1)` in an afterEach
// guard, so on such a WebView the very first navigation throws
// "matched.at is not a function" and the app opens on an error screen
// (QUIROFLOW-APP-3). A plugin is early enough for that one: the initial
// navigation runs on app:created, after every plugin has been set up.
export default defineNuxtPlugin(() => {
  if (typeof Array.prototype.at === 'function') return
  Object.defineProperty(Array.prototype, 'at', {
    value: function at<T>(this: T[], index: number): T | undefined {
      const i = Math.trunc(index) || 0
      return this[i < 0 ? this.length + i : i]
    },
    writable: true,
    configurable: true,
  })
})
