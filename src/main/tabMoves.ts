import type { IpcMain, Rectangle } from 'electron'
import { IPC, type MovedTab, type TabMoveResult } from '../shared/ipc'
import { MAX_SESSIONS, type SessionManager } from './sessions/manager'

/** Height of the strip along a window's top edge where a dropped tab joins that window. */
export const TAB_STRIP = 48

type Point = { x: number; y: number }

/** Where a window for a tab dropped at `at` opens: the pointer lands on its tab strip. */
export function dropBounds(from: Rectangle, at: Point, area: Rectangle): Rectangle {
  const width = Math.min(from.width, area.width)
  const height = Math.min(from.height, area.height)
  const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(v, max))
  return {
    x: clamp(Math.round(at.x) - 120, area.x, area.x + area.width - width),
    y: clamp(Math.round(at.y) - 20, area.y, area.y + area.height - height),
    width,
    height
  }
}

/** Is `at` on the tab strip of a window with these bounds? */
export function onStrip(bounds: Rectangle, at: Point): boolean {
  return (
    at.x >= bounds.x &&
    at.x < bounds.x + bounds.width &&
    at.y >= bounds.y &&
    at.y < bounds.y + TAB_STRIP
  )
}

const isIds = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= MAX_SESSIONS && v.every((x) => typeof x === 'string')

const isPoint = (v: unknown): v is Point =>
  typeof v === 'object' &&
  v !== null &&
  Number.isFinite((v as Point).x) &&
  Number.isFinite((v as Point).y)

export type TabMoveDeps = {
  manager: Pick<SessionManager, 'hold' | 'handOver' | 'claim'>
  /** Another open window whose tab strip is at `at`. */
  windowAt: (at: Point, except: number) => number | null
  /** Opens a window that will ask for a moved tab; returns its id. */
  open: (from: number, at: Point | null) => number
  /** Hands a tab to a window that is already open and brings it forward. */
  deliver: (to: number, tab: MovedTab) => void
}

/**
 * Moves a tab with its running sessions to another window. The source window first asks for
 * the sessions' output to be held, so what it draws last is complete; the held output goes to
 * the new window when that has drawn the screen it was given (`tabClaim`).
 */
export class TabMoves {
  private readonly waiting = new Map<number, MovedTab>()

  constructor(private readonly deps: TabMoveDeps) {}

  move(from: number, ids: string[], tab: MovedTab, at: Point | null, last: boolean): TabMoveResult {
    const target = at && this.deps.windowAt(at, from)
    // The only tab of a window has nothing to gain from a window of its own.
    if (target === null && last) return 'only-tab'
    const to = target ?? this.deps.open(from, at)
    this.deps.manager.handOver(ids, to)
    if (target === null) this.waiting.set(to, tab)
    else this.deps.deliver(to, tab)
    return 'moved'
  }

  /** The tab a new window was opened for; asked for once. */
  take(id: number): MovedTab | null {
    const tab = this.waiting.get(id) ?? null
    this.waiting.delete(id)
    return tab
  }

  closed(id: number): void {
    this.waiting.delete(id)
  }

  register(ipcMain: IpcMain): void {
    ipcMain.handle(IPC.tabHold, (e, ids: unknown) => {
      if (!isIds(ids)) throw new Error('INVALID_ARGS')
      if (!this.deps.manager.hold(ids)) return false
      // The answer to an invoke may overtake events; this event cannot.
      e.sender.send(IPC.tabHeld)
      return true
    })
    ipcMain.handle(IPC.tabMove, (e, p: unknown) => {
      const q = p as { ids: unknown; tab: unknown; at: unknown; last: unknown } | null
      if (!q || !isIds(q.ids) || typeof q.tab !== 'object' || q.tab === null)
        throw new Error('INVALID_ARGS')
      return this.move(
        e.sender.id,
        q.ids,
        q.tab as MovedTab,
        isPoint(q.at) ? q.at : null,
        q.last === true
      )
    })
    ipcMain.handle(IPC.tabTake, (e) => this.take(e.sender.id))
    ipcMain.on(IPC.tabClaim, (_e, ids: unknown) => {
      if (isIds(ids)) this.deps.manager.claim(ids)
    })
  }
}
