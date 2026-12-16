import type { Node, PaneId } from './splitTree'

export interface PaneRect {
  id: PaneId
  x: number
  y: number
  w: number
  h: number
}

/** Flatten the split tree to percentage rectangles (panes stay mounted across re-layout). */
export function layoutRects(
  tree: Node,
  r = { x: 0, y: 0, w: 100, h: 100 },
  out: PaneRect[] = []
): PaneRect[] {
  if (tree.kind === 'leaf') {
    out.push({ id: tree.id, ...r })
  } else if (tree.dir === 'row') {
    const wa = r.w * tree.ratio
    layoutRects(tree.a, { ...r, w: wa }, out)
    layoutRects(tree.b, { ...r, x: r.x + wa, w: r.w - wa }, out)
  } else {
    const ha = r.h * tree.ratio
    layoutRects(tree.a, { ...r, h: ha }, out)
    layoutRects(tree.b, { ...r, y: r.y + ha, h: r.h - ha }, out)
  }
  return out
}
