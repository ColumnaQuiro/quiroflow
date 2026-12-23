import type { App, ObjectDirective } from 'vue'
import { EASE_OUT, fromKeyboard, motionAllowed } from './motion'

// Three directives, registered by both apps (plugins/motion.ts and
// mobile/plugins/motion.client.ts):
//
//   v-glide     on a row of tabs or segments: the mark of the selected one
//               slides to the next instead of jumping.
//   v-reveal    on an <img>: it is uncovered from the top when it arrives.
//   v-magnetic  on the one big button of a public page: it leans a few pixels
//               towards the mouse.

// ---- v-glide

const SELECTED = '[aria-selected="true"], [aria-checked="true"]'
const GLIDE_MS = 200

interface GlideState {
  selected: HTMLElement | null
  observer: MutationObserver
  marker: HTMLElement | null
  finish: () => void
}
const glides = new WeakMap<HTMLElement, GlideState>()

const visible = (color: string) => color !== 'transparent' && !/[,/]\s*0\)$/.test(color)

// What marks the selected item, read from the item itself so each row keeps
// its own look: a filled box, or a line under it. At rest nothing is added;
// the marker exists only while it travels, over the item's own hidden mark.
function glide(root: HTMLElement, state: GlideState, from: HTMLElement, to: HTMLElement) {
  const start = state.marker?.getBoundingClientRect() ?? from.getBoundingClientRect()
  state.finish()
  const end = to.getBoundingClientRect()
  if (!start.width || !end.width) return
  const css = getComputedStyle(to)
  const line = Number.parseFloat(css.borderBottomWidth)
  const filled = visible(css.backgroundColor)
  if (!filled && !(line >= 1.5 && visible(css.borderBottomColor))) return

  const marker = document.createElement('span')
  marker.setAttribute('aria-hidden', 'true')
  const height = filled ? end.height : line
  const startHeight = filled ? start.height : line
  const box = root.getBoundingClientRect()
  Object.assign(marker.style, {
    position: 'absolute',
    zIndex: '-1',
    pointerEvents: 'none',
    boxSizing: 'border-box',
    left: `${end.left - box.left - root.clientLeft + root.scrollLeft}px`,
    top: `${end.bottom - height - box.top - root.clientTop + root.scrollTop}px`,
    width: `${end.width}px`,
    height: `${height}px`,
    background: filled ? css.backgroundColor : css.borderBottomColor,
    ...(filled ? { borderRadius: css.borderRadius, boxShadow: css.boxShadow, border: css.border } : {}),
  })

  const rootBefore = { position: root.style.position, isolation: root.style.isolation }
  const itemBefore = { backgroundColor: to.style.backgroundColor, boxShadow: to.style.boxShadow, borderColor: to.style.borderColor }
  if (getComputedStyle(root).position === 'static') root.style.position = 'relative'
  root.style.isolation = 'isolate'
  Object.assign(to.style, filled ? { backgroundColor: 'transparent', boxShadow: 'none', borderColor: 'transparent' } : { borderColor: 'transparent' })
  root.append(marker)

  const slide = marker.animate(
    [
      { transform: `translate(${start.left - end.left}px, ${start.bottom - startHeight - (end.bottom - height)}px)`, width: `${start.width}px`, height: `${startHeight}px` },
      { transform: 'none', width: `${end.width}px`, height: `${height}px` },
    ],
    { duration: GLIDE_MS, easing: EASE_OUT },
  )
  state.marker = marker
  state.finish = () => {
    state.finish = () => {}
    state.marker = null
    slide.onfinish = null
    slide.cancel()
    marker.remove()
    Object.assign(root.style, rootBefore)
    Object.assign(to.style, itemBefore)
  }
  slide.onfinish = () => state.finish()
}

export const vGlide: ObjectDirective<HTMLElement> = {
  mounted(root) {
    const find = () => root.querySelector<HTMLElement>(SELECTED)
    const state: GlideState = { selected: find(), marker: null, finish: () => {}, observer: new MutationObserver(() => {
      const from = state.selected
      const to = find()
      if (from === to) return
      state.selected = to
      if (from?.isConnected && to && !fromKeyboard() && motionAllowed()) glide(root, state, from, to)
      else state.finish()
    }) }
    state.observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'aria-checked'] })
    glides.set(root, state)
  },
  beforeUnmount(root) {
    const state = glides.get(root)
    state?.observer.disconnect()
    state?.finish()
    glides.delete(root)
  },
  getSSRProps: () => ({}),
}

// ---- v-reveal

export const vReveal: ObjectDirective<HTMLImageElement> = {
  mounted(img) {
    // Already here (cached, or drawn by the server): nothing arrives.
    if (img.complete || !motionAllowed()) return
    img.addEventListener(
      'load',
      () => {
        if (!motionAllowed()) return
        const radius = getComputedStyle(img).borderRadius
        img.animate([{ clipPath: `inset(0 0 100% 0 round ${radius})` }, { clipPath: `inset(0 0 0 0 round ${radius})` }], { duration: 380, easing: EASE_OUT })
      },
      { once: true },
    )
  },
  getSSRProps: () => ({}),
}

// ---- v-magnetic

const PULL_PX = 4
const magnets = new WeakMap<HTMLElement, () => void>()

export const vMagnetic: ObjectDirective<HTMLElement> = {
  mounted(el) {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
    const move = (e: PointerEvent) => {
      if ((el as HTMLButtonElement).disabled || !motionAllowed()) return leave()
      const box = el.getBoundingClientRect()
      const x = ((e.clientX - box.left) / box.width - 0.5) * 2
      const y = ((e.clientY - box.top) / box.height - 0.5) * 2
      el.style.translate = `${(x * PULL_PX).toFixed(1)}px ${(y * PULL_PX * 0.6).toFixed(1)}px`
    }
    const leave = () => {
      el.style.translate = ''
    }
    el.classList.add('qf-magnetic')
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerleave', leave)
    magnets.set(el, () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerleave', leave)
    })
  },
  beforeUnmount(el) {
    magnets.get(el)?.()
    magnets.delete(el)
  },
  getSSRProps: () => ({}),
}

export function registerMotionDirectives(app: App) {
  app.directive('glide', vGlide)
  app.directive('reveal', vReveal)
  app.directive('magnetic', vMagnetic)
}

declare module 'vue' {
  interface GlobalDirectives {
    vGlide: ObjectDirective<HTMLElement>
    vReveal: ObjectDirective<HTMLImageElement>
    vMagnetic: ObjectDirective<HTMLElement>
  }
}
