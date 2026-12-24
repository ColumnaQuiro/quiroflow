// One tooltip for the whole app, shown the moment the pointer is on something.
//
// Icon buttons said what they were through the browser's own `title`
// tooltip, which waits about a second and a half and looks like the operating
// system rather than the app -- so finding a button meant parking on each icon
// in turn. PracticeHub shows a dark label at once, and that is what this is.
//
// Nothing has to opt in: anything with a `title` gets it, and anything with
// `data-tip` too (for a label that should only show as a tooltip, like the
// collapsed sidebar's). `data-tip-side` on the element or any ancestor picks
// the side (default: below); it flips when there is no room.
//
// The native tooltip cannot be switched off while `title` is there, so while
// the mouse is on an element its title is parked in `data-tip-title` and put
// back the moment it leaves. Only real mouse events do that: a test's
// synthetic click (isTrusted false) leaves every attribute where it was, and
// on touch there is no hover to label. Keyboard focus shows the label too
// but never touches the title -- the browser does not show its own on focus.

import { placeTooltip, type TooltipSide } from '~/utils/tooltipPlacement'

// `[data-tip-title]` is an element whose title is parked because the mouse is
// on it. Without it, moving from a button onto its own icon looked for the
// nearest `[title]`, found none (the button's was parked), hid the label and
// put the title back -- so the label blinked on every move inside the button
// and the browser's own tooltip turned up beside it.
const SELECTOR = '[title]:not([title=""]), [data-tip]:not([data-tip=""]), [data-tip-title]'
const SIDES = new Set<TooltipSide>(['top', 'bottom', 'left', 'right'])

export default defineNuxtPlugin((nuxtApp) => {
  let box: HTMLDivElement | null = null
  let anchor: HTMLElement | null = null
  let watcher: MutationObserver | null = null
  let gone: ReturnType<typeof setInterval> | undefined

  function element(): HTMLDivElement {
    if (box) return box
    box = document.createElement('div')
    box.className = 'qf-tip'
    box.setAttribute('role', 'tooltip')
    box.dataset.cy = 'tooltip'
    document.body.appendChild(box)
    return box
  }

  /** Take the title off so the browser does not show its own as well. */
  function park(el: HTMLElement) {
    const title = el.getAttribute('title')
    if (!title) return
    el.dataset.tipTitle = title
    el.removeAttribute('title')
  }

  function restore(el: HTMLElement) {
    const parked = el.dataset.tipTitle
    if (parked === undefined) return
    delete el.dataset.tipTitle
    // Something re-rendered it with a newer title meanwhile: that one wins.
    if (!el.hasAttribute('title')) el.setAttribute('title', parked)
  }

  function textOf(el: HTMLElement): string {
    return (el.dataset.tip || el.getAttribute('title') || el.dataset.tipTitle || '').trim()
  }

  function place() {
    if (!anchor || !box) return
    const text = textOf(anchor)
    if (!text) return hide()
    box.textContent = text
    const sideAttr = anchor.closest<HTMLElement>('[data-tip-side]')?.dataset.tipSide as TooltipSide | undefined
    const r = anchor.getBoundingClientRect()
    const { top, left, side } = placeTooltip(
      { top: r.top, left: r.left, width: r.width, height: r.height },
      { width: box.offsetWidth, height: box.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      sideAttr && SIDES.has(sideAttr) ? sideAttr : 'bottom',
    )
    box.style.top = `${Math.round(top)}px`
    box.style.left = `${Math.round(left)}px`
    box.dataset.side = side
  }

  function show(el: HTMLElement, byMouse: boolean) {
    if (anchor === el) return
    hide()
    if (byMouse) park(el)
    anchor = el
    const b = element()
    // Measured where it cannot be seen, then moved into place.
    b.dataset.open = 'false'
    b.style.top = '-9999px'
    b.style.left = '-9999px'
    place()
    if (anchor !== el) return
    b.dataset.open = 'true'
    // A re-render that puts the title back (or changes it) while the mouse is
    // still there: take it again and show the new words.
    watcher = new MutationObserver(() => {
      if (!anchor) return
      if (byMouse && anchor.hasAttribute('title')) park(anchor)
      place()
    })
    watcher.observe(el, { attributes: true, attributeFilter: ['title', 'data-tip'] })
    // The button was removed under the pointer (a dialog closed, a row went):
    // no pointerout ever comes for it.
    gone = setInterval(() => {
      if (anchor && !anchor.isConnected) hide()
    }, 250)
  }

  function hide() {
    watcher?.disconnect()
    watcher = null
    clearInterval(gone)
    if (anchor) restore(anchor)
    anchor = null
    if (!box) return
    box.dataset.open = 'false'
    // Its words go too: "Delete SUMMER" stayed in the page after SUMMER had.
    box.textContent = ''
  }

  function target(e: Event): HTMLElement | null {
    const t = e.target
    return t instanceof Element ? t.closest<HTMLElement>(SELECTOR) : null
  }

  document.addEventListener('pointerover', (e) => {
    if (!e.isTrusted || e.pointerType !== 'mouse') return
    const el = target(e)
    if (el) show(el, true)
    else hide()
  }, true)

  document.addEventListener('pointerout', (e) => {
    if (!anchor || e.pointerType !== 'mouse') return
    const to = e.relatedTarget
    // Moving between a button and its own icon is not leaving it.
    if (to instanceof Node && anchor.contains(to)) return
    hide()
  }, true)

  document.addEventListener('focusin', (e) => {
    const el = target(e)
    if (el && el.matches(':focus-visible')) show(el, false)
  }, true)
  document.addEventListener('focusout', () => {
    if (anchor && !anchor.dataset.tipTitle) hide()
  }, true)

  // Pressing it or scrolling: the label has said what it had to say. Under the
  // mouse the title stays parked until the pointer leaves, or the browser's
  // own tooltip would turn up a second later on the button just clicked.
  function dismiss() {
    if (anchor?.dataset.tipTitle !== undefined || (anchor && anchor.matches(':hover'))) {
      if (box) box.dataset.open = 'false'
    } else hide()
  }
  document.addEventListener('pointerdown', dismiss, true)
  document.addEventListener('scroll', dismiss, { capture: true, passive: true })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide()
  }, true)
  window.addEventListener('blur', hide)
  nuxtApp.hook('page:start', hide)
})
