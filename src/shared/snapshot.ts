/**
 * A saved set of tabs: their split layout, what each pane runs and where. Used
 * to restore the last session and for workspace templates. Pure and shared by
 * main (checks what it stores) and the renderer.
 */

export type SplitNode =
  | { kind: 'leaf'; id: string }
  | { kind: 'split'; dir: 'row' | 'column'; ratio: number; a: SplitNode; b: SplitNode }

/** What a pane opens. SFTP over a terminal's connection cannot be reopened. */
export type SavedSpec =
  | { kind: 'local'; shell?: string }
  | { kind: 'ssh'; spec: { hostId: string } | { target: string } }
  | { kind: 'sftp'; source: { kind: 'ssh'; hostId: string } }
  | { kind: 'logs' }
  | { kind: 'project' }

export interface SavedPane {
  spec: SavedSpec
  /** Folder to start in (terminals). */
  cwd?: string
  /** Typed into the terminal once it starts and run (workspace templates). */
  run?: string
  /** Typed in but not run: the user reads it and presses Enter (install commands). */
  typed?: string
}

export interface SavedTab {
  title: string
  userTitle: boolean
  root: SplitNode
  focused: string
}

export interface Snapshot {
  version: 1
  tabs: SavedTab[]
  /** Index of the active tab. */
  active: number
  panes: Record<string, SavedPane>
}

export interface Workspace {
  id: string
  name: string
  snapshot: Snapshot
}

export const MAX_TABS = 50
export const MAX_RUN = 1000
export const MAX_WORKSPACE_NAME = 60
export const MAX_WORKSPACES = 100

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isStr = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && !v.includes('\0')

function isNode(n: unknown, depth = 0): n is SplitNode {
  if (!isObj(n) || depth > 16) return false
  if (n.kind === 'leaf') return isStr(n.id, 64)
  return (
    n.kind === 'split' &&
    (n.dir === 'row' || n.dir === 'column') &&
    typeof n.ratio === 'number' &&
    n.ratio > 0 &&
    n.ratio < 1 &&
    isNode(n.a, depth + 1) &&
    isNode(n.b, depth + 1)
  )
}

export function leafIds(n: SplitNode): string[] {
  return n.kind === 'leaf' ? [n.id] : [...leafIds(n.a), ...leafIds(n.b)]
}

function isSpec(s: unknown): s is SavedSpec {
  if (!isObj(s)) return false
  switch (s.kind) {
    case 'local':
      return s.shell === undefined || isStr(s.shell, 32)
    case 'ssh':
      return (
        isObj(s.spec) &&
        (isStr(s.spec.hostId, 64) || isStr(s.spec.target, 300)) &&
        Object.keys(s.spec).length === 1
      )
    case 'sftp':
      return isObj(s.source) && s.source.kind === 'ssh' && isStr(s.source.hostId, 64)
    case 'logs':
    case 'project':
      return true
    default:
      return false
  }
}

const isPane = (p: unknown): p is SavedPane =>
  isObj(p) &&
  isSpec(p.spec) &&
  (p.cwd === undefined || isStr(p.cwd, 4096)) &&
  (p.run === undefined || (typeof p.run === 'string' && p.run.length <= MAX_RUN)) &&
  (p.typed === undefined ||
    (typeof p.typed === 'string' && p.typed.length <= MAX_RUN && !/[\r\n]/.test(p.typed)))

/** Structure check of untrusted data (a file on disk). */
export function isSnapshot(v: unknown): v is Snapshot {
  if (!isObj(v) || v.version !== 1 || !Array.isArray(v.tabs) || v.tabs.length > MAX_TABS) {
    return false
  }
  if (!isObj(v.panes) || typeof v.active !== 'number') return false
  const panes = v.panes
  return v.tabs.every((t: unknown) => {
    if (!isObj(t) || typeof t.title !== 'string' || t.title.length > 200) return false
    if (typeof t.userTitle !== 'boolean' || !isNode(t.root)) return false
    const ids = leafIds(t.root)
    return ids.includes(t.focused as string) && ids.every((id) => isPane(panes[id]))
  })
}

export const isWorkspace = (v: unknown): v is Workspace =>
  isObj(v) && isStr(v.id, 64) && isStr(v.name, MAX_WORKSPACE_NAME) && isSnapshot(v.snapshot)

/**
 * The same tabs with fresh pane ids, so a snapshot can be opened more than once
 * (and never clashes with panes already open).
 */
export function withFreshIds(s: Snapshot, newId: () => string): Snapshot {
  const map = new Map<string, string>()
  const id = (old: string): string => {
    let n = map.get(old)
    if (!n) map.set(old, (n = newId()))
    return n
  }
  const remap = (n: SplitNode): SplitNode =>
    n.kind === 'leaf' ? { kind: 'leaf', id: id(n.id) } : { ...n, a: remap(n.a), b: remap(n.b) }
  const tabs = s.tabs.map((t) => ({ ...t, root: remap(t.root), focused: id(t.focused) }))
  const panes: Record<string, SavedPane> = {}
  for (const [old, p] of Object.entries(s.panes)) if (map.has(old)) panes[map.get(old)!] = p
  return { ...s, tabs, panes }
}
