// Holding a finger on an icon says what it is (8 Dec 2026).
//
// The web shows a label the moment the mouse is on an icon (the root's
// plugins/tooltip.client.ts); a phone has no hover, so an icon whose meaning
// was not obvious could only be found out by pressing it. Here a press held
// for half a second shows the same words above the icon, and letting go
// hides them WITHOUT doing what the icon does -- the way iOS's own toolbars
// behave. A tap is untouched.
//
// Nothing has to opt in: any button or link that names itself (data-tip,
// aria-label or title) and shows no words of its own is an icon. A button
// with a visible label ("Guardar") already says what it is, so it is left
// alone, and so is a count drawn on an icon ("12"), which is not a label.

const HOLD_MS = 450
const SLOP_PX = 10
const CONTROL = 'button, a[href], [role="button"], [role="switch"], [role="tab"]'

function labelOf(el: HTMLElement): string | null {
  const label = (el.dataset.tip || el.getAttribute('aria-label') || el.getAttribute('title') || el.dataset.tipTitle || '').trim()
  if (!label) return null
  // Visible words of its own: not an icon. A short count (a badge) is not words.
  const text = (el.innerText || '').replace(/\s+/g, ' ').trim()
  if (text && !/^[\d+·.,]{1,4}$/.test(text)) return null
  return label
}

export default defineNuxtPlugin(() => {
  let timer: ReturnType<typeof setTimeout> | null = null
  let box: HTMLDivElement | null = null
  let start: { x: number; y: number } | null = null
  let shown = false
  let swallowUntil = 0

  function element(): HTMLDivElement {
    if (box) return box
    box = document.createElement('div')
    box.setAttribute('role', 'tooltip')
    box.dataset.cy = 'long-press-tip'
    Object.assign(box.style, {
      position: 'fixed',
      zIndex: '2147483000',
      maxWidth: '240px',
      padding: '6px 10px',
      borderRadius: '8px',
      font: '500 13px/1.3 -apple-system, system-ui, sans-serif',
      background: 'rgb(var(--color-ink-900))',
      color: 'rgb(var(--color-surface))',
      boxShadow: '0 4px 14px rgba(0,0,0,.18)',
      pointerEvents: 'none',
      opacity: '0',
      transform: 'translateY(4px)',
      transition: 'opacity 120ms ease-out, transform 120ms ease-out',
    })
    document.body.appendChild(box)
    return box
  }

  function show(anchor: HTMLElement, label: string) {
    const tip = element()
    tip.textContent = label
    tip.style.display = 'block'
    const r = anchor.getBoundingClientRect()
    const w = tip.offsetWidth
    const h = tip.offsetHeight
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8)
    // Above the icon; below it when the icon is at the very top of the screen.
    const above = r.top - h - 10
    const top = above > 40 ? above : r.bottom + 10
    tip.style.left = `${left}px`
    tip.style.top = `${top}px`
    requestAnimationFrame(() => {
      tip.style.opacity = '1'
      tip.style.transform = 'translateY(0)'
    })
    shown = true
  }

  function hide() {
    if (timer) clearTimeout(timer)
    timer = null
    start = null
    if (!box) return
    const b = box
    b.style.opacity = '0'
    b.style.transform = 'translateY(4px)'
    setTimeout(() => { if (!shown) b.style.display = 'none' }, 140)
  }

  function onTouchStart(e: TouchEvent) {
    shown = false
    hide()
    if (e.touches.length !== 1) return
    const control = (e.target as HTMLElement | null)?.closest<HTMLElement>(CONTROL)
    if (!control || control.hasAttribute('disabled')) return
    const label = labelOf(control)
    if (!label) return
    const t = e.touches[0]!
    start = { x: t.clientX, y: t.clientY }
    timer = setTimeout(() => {
      timer = null
      show(control, label)
    }, HOLD_MS)
  }
  function onTouchMove(e: TouchEvent) {
    const t = e.touches[0]
    if (!start || !t) return
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > SLOP_PX) {
      shown = false
      hide()
    }
  }
  function onTouchEnd() {
    // The label was up: letting go only hides it, the icon does nothing.
    if (shown) swallowUntil = Date.now() + 500
    shown = false
    hide()
  }
  function onClick(e: MouseEvent) {
    if (!swallowUntil || Date.now() > swallowUntil) return
    swallowUntil = 0
    e.preventDefault()
    e.stopPropagation()
  }
  // A long press on a link opens the system's own menu; not while labelling.
  function onContextMenu(e: Event) {
    if (shown || timer) e.preventDefault()
  }

  document.addEventListener('touchstart', onTouchStart, { passive: true })
  document.addEventListener('touchmove', onTouchMove, { passive: true })
  document.addEventListener('touchend', onTouchEnd, { passive: true })
  document.addEventListener('touchcancel', onTouchEnd, { passive: true })
  document.addEventListener('click', onClick, { capture: true })
  document.addEventListener('contextmenu', onContextMenu, { capture: true })
})
