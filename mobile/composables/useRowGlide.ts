import type { Ref } from 'vue'

// Rows that move to a new place slide there instead of jumping: a message
// arrives and its conversation travels to the top while the others make room.
// Only the rows on screen, only when the order changed by itself -- `same`
// names the view, and picking another filter or searching is a new list, not
// a move.
const EASE = 'cubic-bezier(.22,1,.36,1)'

export function useRowGlide(list: Ref<HTMLElement | null | undefined>, order: () => string[], same: () => string) {
  let lastView = same()
  const onScreen = () => {
    const box = list.value
    const rows = new Map<string, { el: HTMLElement; top: number }>()
    if (!box) return rows
    const frame = box.getBoundingClientRect()
    for (const el of box.querySelectorAll<HTMLElement>('[data-row]')) {
      const top = el.offsetTop - box.scrollTop
      if (top > frame.height) break
      if (top + el.offsetHeight > 0) rows.set(el.dataset.row!, { el, top })
    }
    return rows
  }
  watch(
    () => order().join('\n'),
    (_now, before) => {
      const view = same()
      const moved = view === lastView && !!before
      lastView = view
      if (!moved || !list.value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const was = onScreen()
      void nextTick(() => {
        for (const [key, { el, top }] of onScreen()) {
          // New on screen: from just above where it lands.
          const by = was.has(key) ? was.get(key)!.top - top : -el.offsetHeight
          if (by) el.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 340, easing: EASE })
        }
      })
    },
    { flush: 'pre' },
  )
}
