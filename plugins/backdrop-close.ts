// `v-backdrop-close="handler"`: closes a dialog when its backdrop is clicked,
// and only then.
//
// `@click.self` on the backdrop looked like that and was not. The browser
// sends `click` to the nearest element that holds BOTH the press and the
// release, so selecting the text in an input and letting go past the
// panel's edge -- press on the input, release on the backdrop -- is a click
// on the backdrop as far as `.self` can tell, and the dialog closed with
// whatever had been typed in it. The same for a press on the backdrop that
// is released inside the panel.
//
// So this remembers where the press and the release landed, and calls the
// handler only for a click that pressed AND released on the backdrop itself.
// Both are read in the capture phase, so a `.stop` somewhere inside the
// panel cannot hide them. A click with no press seen at all (`el.click()`,
// a synthetic event) still closes, as `@click.self` did.
//
//   <div class="fixed inset-0 …" v-backdrop-close="() => emit('close')">
//
// The value is a function, not a statement: `v-backdrop-close="close"` or
// `v-backdrop-close="() => { open = false }"`. Escape and the close button
// are untouched; useFocusTrap still owns Escape.
//
// `npm run lint` refuses `@click.self`, so a new dialog cannot bring the old
// behaviour back.
import type { Directive, ObjectDirective } from 'vue'

type BackdropHandler = (e: MouseEvent) => void

interface BackdropState {
  handler: BackdropHandler | null | undefined
  // null = not seen since the last click.
  pressedOnSelf: boolean | null
  releasedOnSelf: boolean | null
  remove: () => void
}

const states = new WeakMap<HTMLElement, BackdropState>()

const vBackdropClose: ObjectDirective<HTMLElement, BackdropHandler | null | undefined> = {
  mounted(el, binding) {
    const state: BackdropState = { handler: binding.value, pressedOnSelf: null, releasedOnSelf: null, remove: () => {} }
    // pointerdown and mousedown both, because a pointerdown handler that
    // calls preventDefault() suppresses the mousedown after it, and Cypress's
    // trigger('mousedown') sends no pointerdown.
    const onPress = (e: Event) => {
      state.pressedOnSelf = e.target === el
    }
    const onRelease = (e: Event) => {
      state.releasedOnSelf = e.target === el
    }
    const onClick = (e: MouseEvent) => {
      const pressedAndReleasedHere = state.pressedOnSelf !== false && state.releasedOnSelf !== false
      state.pressedOnSelf = null
      state.releasedOnSelf = null
      if (e.target !== el || !pressedAndReleasedHere) return
      state.handler?.(e)
    }
    el.addEventListener('pointerdown', onPress, true)
    el.addEventListener('mousedown', onPress, true)
    el.addEventListener('pointerup', onRelease, true)
    el.addEventListener('mouseup', onRelease, true)
    el.addEventListener('click', onClick)
    state.remove = () => {
      el.removeEventListener('pointerdown', onPress, true)
      el.removeEventListener('mousedown', onPress, true)
      el.removeEventListener('pointerup', onRelease, true)
      el.removeEventListener('mouseup', onRelease, true)
      el.removeEventListener('click', onClick)
    }
    states.set(el, state)
  },
  updated(el, binding) {
    const state = states.get(el)
    if (state) state.handler = binding.value
  },
  beforeUnmount(el) {
    states.get(el)?.remove()
    states.delete(el)
  },
  // Nothing to render on the server; registered there only so SSR resolves it.
  getSSRProps: () => ({}),
}

export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.directive('backdrop-close', vBackdropClose)
})

declare module 'vue' {
  interface GlobalDirectives {
    vBackdropClose: Directive<HTMLElement, BackdropHandler | null | undefined>
  }
}
