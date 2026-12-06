// Where a tooltip goes, given what it points at. Kept apart from the plugin
// that draws it (plugins/tooltip.client.ts) so it can be tested without a DOM.

export type TooltipSide = 'top' | 'bottom' | 'right' | 'left'

export interface TooltipRect {
  top: number
  left: number
  width: number
  height: number
}

/** Gap between the anchor and the tooltip, and the least room kept to the window's edge. */
const GAP = 8
const EDGE = 8

/**
 * The tooltip's top-left corner. It goes on `side` when it fits there and on
 * the opposite side when it does not, then slides along that side to stay
 * inside the window -- a button at the right edge gets its label pulled in
 * rather than cut off.
 */
export function placeTooltip(
  anchor: TooltipRect,
  tip: { width: number; height: number },
  viewport: { width: number; height: number },
  side: TooltipSide = 'bottom',
): { top: number; left: number; side: TooltipSide } {
  const fits: Record<TooltipSide, boolean> = {
    top: anchor.top - GAP - tip.height >= EDGE,
    bottom: anchor.top + anchor.height + GAP + tip.height <= viewport.height - EDGE,
    left: anchor.left - GAP - tip.width >= EDGE,
    right: anchor.left + anchor.width + GAP + tip.width <= viewport.width - EDGE,
  }
  const opposite: Record<TooltipSide, TooltipSide> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }
  const chosen = fits[side] || !fits[opposite[side]] ? side : opposite[side]

  const clamp = (v: number, size: number, room: number) => Math.max(EDGE, Math.min(v, room - EDGE - size))

  if (chosen === 'top' || chosen === 'bottom') {
    return {
      side: chosen,
      top: chosen === 'top' ? anchor.top - GAP - tip.height : anchor.top + anchor.height + GAP,
      left: clamp(anchor.left + anchor.width / 2 - tip.width / 2, tip.width, viewport.width),
    }
  }
  return {
    side: chosen,
    top: clamp(anchor.top + anchor.height / 2 - tip.height / 2, tip.height, viewport.height),
    left: chosen === 'right' ? anchor.left + anchor.width + GAP : anchor.left - GAP - tip.width,
  }
}
