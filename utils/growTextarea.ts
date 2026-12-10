// Sizes a textarea to the text in it, so a note reads as a page rather than
// scrolling inside a fixed box.
//
// Measuring means setting the box to `height: auto` for an instant, which
// shortens everything under it. Anything scrolled further than the shorter
// page allows has its scroll clamped up at that instant, and putting the
// height back does not bring it down again. On Mi Día every tap on a
// listing chip rewrites Action's "Ajustado: …" line and re-measures the
// boxes, so each tap threw the note back up to Subjective (10 Dec 2026). So
// whatever was scrolled keeps its place across the measurement.
export function growTextarea(el: HTMLTextAreaElement | null | undefined, minHeight = 0) {
  if (!el) return
  const kept: [Element, number][] = []
  for (let p: Element | null = el.parentElement; p; p = p.parentElement) {
    if (p.scrollTop) kept.push([p, p.scrollTop])
  }
  const root = typeof document === 'undefined' ? null : document.scrollingElement
  if (root && root.scrollTop && !kept.some(([p]) => p === root)) kept.push([root, root.scrollTop])
  el.style.height = 'auto'
  el.style.height = `${Math.max(el.scrollHeight, minHeight)}px`
  for (const [p, top] of kept) if (p.scrollTop !== top) p.scrollTop = top
}
