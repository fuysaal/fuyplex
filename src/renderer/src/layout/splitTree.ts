export type PaneId = string
/** row = side by side (split right), column = stacked (split down) */
export type Dir = 'row' | 'column'
export type Node =
  { kind: 'leaf'; id: PaneId } | { kind: 'split'; dir: Dir; ratio: number; a: Node; b: Node }
export type Side = 'left' | 'right' | 'up' | 'down'

const MIN_RATIO = 0.1
const MAX_RATIO = 0.9
const EPS = 1e-9

export function leaves(tree: Node): PaneId[] {
  return tree.kind === 'leaf' ? [tree.id] : [...leaves(tree.a), ...leaves(tree.b)]
}

export function splitPane(tree: Node, target: PaneId, dir: Dir, newId: PaneId): Node {
  if (tree.kind === 'leaf') {
    if (tree.id !== target) return tree
    return { kind: 'split', dir, ratio: 0.5, a: tree, b: { kind: 'leaf', id: newId } }
  }
  const a = splitPane(tree.a, target, dir, newId)
  const b = splitPane(tree.b, target, dir, newId)
  return a === tree.a && b === tree.b ? tree : { ...tree, a, b }
}

export function closePane(tree: Node, target: PaneId): Node | null {
  if (tree.kind === 'leaf') return tree.id === target ? null : tree
  const a = closePane(tree.a, target)
  const b = closePane(tree.b, target)
  if (a === null) return b
  if (b === null) return a
  return a === tree.a && b === tree.b ? tree : { ...tree, a, b }
}

type Rect = { x: number; y: number; w: number; h: number }

function rects(
  tree: Node,
  r: Rect = { x: 0, y: 0, w: 1, h: 1 },
  out = new Map<PaneId, Rect>()
): Map<PaneId, Rect> {
  if (tree.kind === 'leaf') {
    out.set(tree.id, r)
  } else if (tree.dir === 'row') {
    const wa = r.w * tree.ratio
    rects(tree.a, { ...r, w: wa }, out)
    rects(tree.b, { ...r, x: r.x + wa, w: r.w - wa }, out)
  } else {
    const ha = r.h * tree.ratio
    rects(tree.a, { ...r, h: ha }, out)
    rects(tree.b, { ...r, y: r.y + ha, h: r.h - ha }, out)
  }
  return out
}

/** The leaf with the most room, and the side of it that is longer on screen (aspect = width / height of the tab). */
export function roomiest(tree: Node, aspect: number): { id: PaneId; dir: Dir } {
  let best: { id: PaneId; dir: Dir } = { id: leaves(tree)[0], dir: 'row' }
  let area = 0
  for (const [id, r] of rects(tree)) {
    if (r.w * r.h <= area + EPS) continue
    area = r.w * r.h
    best = { id, dir: r.w * aspect >= r.h ? 'row' : 'column' }
  }
  return best
}

const overlap = (a0: number, a1: number, b0: number, b1: number): number =>
  Math.min(a1, b1) - Math.max(a0, b0)

export function neighbor(tree: Node, from: PaneId, side: Side): PaneId | null {
  const all = rects(tree)
  const f = all.get(from)
  if (!f) return null
  let best: PaneId | null = null
  let bestDist = Infinity
  let bestOverlap = -Infinity
  for (const [id, r] of all) {
    if (id === from) continue
    let dist: number
    let ov: number
    if (side === 'left' || side === 'right') {
      dist = side === 'left' ? f.x - (r.x + r.w) : r.x - (f.x + f.w)
      ov = overlap(f.y, f.y + f.h, r.y, r.y + r.h)
    } else {
      dist = side === 'up' ? f.y - (r.y + r.h) : r.y - (f.y + f.h)
      ov = overlap(f.x, f.x + f.w, r.x, r.x + r.w)
    }
    if (dist < -EPS || ov <= EPS) continue
    if (dist < bestDist - EPS || (Math.abs(dist - bestDist) <= EPS && ov > bestOverlap)) {
      best = id
      bestDist = dist
      bestOverlap = ov
    }
  }
  return best
}

const clamp = (n: number): number => Math.min(MAX_RATIO, Math.max(MIN_RATIO, n))

/**
 * Moves the divider of the nearest ancestor split on the side's axis:
 * 'right'/'down' -> ratio += delta, 'left'/'up' -> ratio -= delta, regardless of
 * which child holds the target. Ratio clamped to [0.1, 0.9]. No matching ancestor -> unchanged.
 */
export function resizePane(tree: Node, target: PaneId, side: Side, delta: number): Node {
  const axis: Dir = side === 'left' || side === 'right' ? 'row' : 'column'
  const sign = side === 'right' || side === 'down' ? 1 : -1
  // returns [newTree, handled]; deepest matching ancestor wins
  const walk = (n: Node): { node: Node; has: boolean; done: boolean } => {
    if (n.kind === 'leaf') return { node: n, has: n.id === target, done: false }
    const ra = walk(n.a)
    if (ra.done) return { node: { ...n, a: ra.node }, has: true, done: true }
    const rb = walk(n.b)
    if (rb.done) return { node: { ...n, b: rb.node }, has: true, done: true }
    if (!ra.has && !rb.has) return { node: n, has: false, done: false }
    if (n.dir === axis) {
      return { node: { ...n, ratio: clamp(n.ratio + sign * delta) }, has: true, done: true }
    }
    return { node: n, has: true, done: false }
  }
  const res = walk(tree)
  return res.done ? res.node : tree
}
