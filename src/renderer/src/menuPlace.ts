/** Space kept between a menu and the window edge. */
const GAP = 4

/**
 * Where a menu opened at (x, y) goes so that all of it is inside the window:
 * above the point when there is no room below, and moved left at the right edge.
 */
export function placeMenu(
  at: { x: number; y: number },
  menu: { w: number; h: number },
  view: { w: number; h: number }
): { left: number; top: number } {
  const left = Math.max(GAP, Math.min(at.x, view.w - menu.w - GAP))
  const below = at.y + menu.h + GAP <= view.h
  const top = below ? at.y : at.y - menu.h >= GAP ? at.y - menu.h : view.h - menu.h - GAP
  return { left, top: Math.max(GAP, top) }
}
