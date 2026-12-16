import {
  closePane,
  leaves,
  neighbor,
  resizePane,
  splitPane,
  type Dir,
  type Node,
  type PaneId,
  type Side
} from './splitTree'

/** Longest title a user may give a tab. */
export const MAX_TAB_TITLE = 60

export type Tab = {
  id: string
  title: string
  root: Node
  focused: PaneId
  /** Pane filling the tab, or null. Ends on split, close, or focus moving to another pane. */
  zoomed: PaneId | null
  /** Title was set by the user; automatic retitles no longer apply. */
  userTitle: boolean
}
export type TabsState = { tabs: Tab[]; active: string | null }
export type TabsAction =
  | { type: 'open'; tab: Tab }
  | { type: 'close'; id: string }
  | { type: 'activate'; id: string }
  | { type: 'activateIndex'; index: number }
  | { type: 'cycle'; delta: 1 | -1 }
  | { type: 'split'; dir: Dir; newId: PaneId }
  | { type: 'closePane'; paneId: PaneId }
  | { type: 'focus'; paneId: PaneId }
  | { type: 'focusDir'; side: Side }
  | { type: 'resize'; side: Side; delta: number }
  | { type: 'toggleZoom' }
  /** `user` pins the title; `status` (e.g. disconnected marker) always applies; default is automatic. */
  | { type: 'rename'; id: string; title: string; by?: 'user' | 'status' }

function removeTab(s: TabsState, id: string): TabsState {
  const idx = s.tabs.findIndex((t) => t.id === id)
  if (idx < 0) return s
  const tabs = s.tabs.filter((t) => t.id !== id)
  if (s.active !== id) return { ...s, tabs }
  if (tabs.length === 0) return { tabs, active: null }
  return { tabs, active: tabs[Math.min(idx, tabs.length - 1)].id }
}

function updateActive(s: TabsState, fn: (t: Tab) => Tab): TabsState {
  if (s.active === null) return s
  return { ...s, tabs: s.tabs.map((t) => (t.id === s.active ? fn(t) : t)) }
}

/** Sibling subtree of the leaf `target`, or null if it is the root. */
function siblingOf(tree: Node, target: PaneId): Node | null {
  if (tree.kind === 'leaf') return null
  if (tree.a.kind === 'leaf' && tree.a.id === target) return tree.b
  if (tree.b.kind === 'leaf' && tree.b.id === target) return tree.a
  return siblingOf(tree.a, target) ?? siblingOf(tree.b, target)
}

export function tabsReducer(s: TabsState, a: TabsAction): TabsState {
  switch (a.type) {
    case 'open':
      return { tabs: [...s.tabs, a.tab], active: a.tab.id }
    case 'close':
      return removeTab(s, a.id)
    case 'activate':
      return s.tabs.some((t) => t.id === a.id) ? { ...s, active: a.id } : s
    case 'activateIndex': {
      if (s.tabs.length === 0) return s
      const i = Math.max(0, Math.min(a.index, s.tabs.length - 1))
      return { ...s, active: s.tabs[i].id }
    }
    case 'cycle': {
      if (s.tabs.length === 0) return s
      const cur = s.tabs.findIndex((t) => t.id === s.active)
      const n = s.tabs.length
      return { ...s, active: s.tabs[((((cur < 0 ? 0 : cur) + a.delta) % n) + n) % n].id }
    }
    case 'split':
      return updateActive(s, (t) => ({
        ...t,
        root: splitPane(t.root, t.focused, a.dir, a.newId),
        focused: a.newId,
        zoomed: null
      }))
    case 'closePane': {
      const tab = s.tabs.find((t) => leaves(t.root).includes(a.paneId))
      if (!tab) return s
      const root = closePane(tab.root, a.paneId)
      if (root === null) return removeTab(s, tab.id)
      const sibling = siblingOf(tab.root, a.paneId)
      const focused = tab.focused !== a.paneId ? tab.focused : leaves(sibling ?? root)[0]
      return {
        ...s,
        tabs: s.tabs.map((t) => (t.id === tab.id ? { ...t, root, focused, zoomed: null } : t))
      }
    }
    case 'focus':
      return updateActive(s, (t) =>
        leaves(t.root).includes(a.paneId) && a.paneId !== t.focused
          ? { ...t, focused: a.paneId, zoomed: null }
          : t
      )
    case 'focusDir':
      return updateActive(s, (t) => {
        const next = neighbor(t.root, t.focused, a.side)
        return next === null ? t : { ...t, focused: next, zoomed: null }
      })
    case 'resize':
      return updateActive(s, (t) => ({
        ...t,
        root: resizePane(t.root, t.focused, a.side, a.delta)
      }))
    case 'toggleZoom': {
      const tab = s.tabs.find((t) => t.id === s.active)
      if (!tab || tab.root.kind === 'leaf') return s
      return updateActive(s, (t) => ({ ...t, zoomed: t.zoomed === null ? t.focused : null }))
    }
    case 'rename':
      return {
        ...s,
        tabs: s.tabs.map((t) => {
          if (t.id !== a.id || (t.userTitle && a.by === undefined)) return t
          return { ...t, title: a.title, userTitle: t.userTitle || a.by === 'user' }
        })
      }
  }
}
