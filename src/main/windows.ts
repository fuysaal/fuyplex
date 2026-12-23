import { AsyncLocalStorage } from 'node:async_hooks'
import type { BrowserWindow, IpcMain, Rectangle } from 'electron'
import { IPC, type ConfigKind } from '../shared/ipc'

/** Requests that change something every window shows, and what it is. */
const CONFIG_WRITES: ReadonlyMap<string, ConfigKind> = new Map<string, ConfigKind>([
  [IPC.settingsSave, 'settings'],
  [IPC.keybindingsSave, 'keybindings'],
  [IPC.hostsSave, 'hosts'],
  [IPC.hostsRemove, 'hosts'],
  [IPC.hostsMove, 'hosts'],
  [IPC.groupsAdd, 'hosts'],
  [IPC.groupsRename, 'hosts'],
  [IPC.groupsRemove, 'hosts'],
  [IPC.snippetsSave, 'snippets'],
  [IPC.snippetsRemove, 'snippets'],
  [IPC.workspacesSave, 'workspaces'],
  [IPC.workspacesRemove, 'workspaces'],
  [IPC.backupApply, 'all']
])

/** Pixels a new window is moved from the one it was opened over. */
const CASCADE = 30

/** Where a new window opens: a step away from `from`, inside the screen's work area. */
export function cascade(from: Rectangle, area: Rectangle): Rectangle {
  const width = Math.min(from.width, area.width)
  const height = Math.min(from.height, area.height)
  const fitsX = from.x + CASCADE + width <= area.x + area.width
  const fitsY = from.y + CASCADE + height <= area.y + area.height
  return {
    x: fitsX ? Math.max(area.x, from.x + CASCADE) : area.x,
    y: fitsY ? Math.max(area.y, from.y + CASCADE) : area.y,
    width,
    height
  }
}

/** How long a window stays at full speed after it last fell behind. */
const HURRY_MS = 5000

/**
 * The open Fuyplex windows. A window is named by its webContents id; every terminal, SFTP
 * session and prompt belongs to the window that asked for it.
 */
export class Windows {
  /** Oldest first. */
  private open: { id: number; win: BrowserWindow }[] = []
  private focused: number | null = null
  private readonly hurried = new Map<number, NodeJS.Timeout>()
  private readonly caller = new AsyncLocalStorage<number>()

  add(win: BrowserWindow): number {
    const id = win.webContents.id
    this.open.push({ id, win })
    this.focused = id
    win.on('focus', () => {
      this.focused = id
    })
    win.on('closed', () => {
      this.open = this.open.filter((w) => w.id !== id)
      if (this.focused === id) this.focused = this.open.at(-1)?.id ?? null
    })
    return id
  }

  get count(): number {
    return this.open.length
  }

  /** The window used last. */
  last(): BrowserWindow | null {
    return this.byId(this.focused)
  }

  get(id: number | undefined): BrowserWindow | null {
    return this.byId(id ?? null)
  }

  /** The window, other than `except`, for which `test` holds; the one used last wins. */
  find(test: (win: BrowserWindow) => boolean, except: number): number | null {
    const hits = this.open.filter((w) => w.id !== except && !w.win.isDestroyed() && test(w.win))
    return (hits.find((w) => w.id === this.focused) ?? hits.at(-1))?.id ?? null
  }

  /** The oldest open window: its tabs are the ones restored at the next start. */
  primary(): number | null {
    return this.open[0]?.id ?? null
  }

  /** The window whose request is being handled, else the one used last. */
  current(): number | undefined {
    return this.caller.getStore() ?? this.focused ?? undefined
  }

  /** The window for a question: when the one that asks was closed, the one used last. */
  asked(): number | undefined {
    const id = this.caller.getStore()
    return this.get(id) ? id : (this.focused ?? undefined)
  }

  run<T>(id: number, fn: () => T): T {
    return this.caller.run(id, fn)
  }

  /**
   * A window behind on terminal output runs at full speed until it has caught up: hidden
   * or minimized, its timers would fire once a second and hold a build in it back.
   */
  hurry(owner?: number): void {
    for (const { id, win } of this.open) {
      if ((owner !== undefined && id !== owner) || win.isDestroyed()) continue
      const timer = this.hurried.get(id)
      if (timer) clearTimeout(timer)
      else win.webContents.setBackgroundThrottling(false)
      this.hurried.set(
        id,
        setTimeout(() => {
          this.hurried.delete(id)
          this.byId(id)?.webContents.setBackgroundThrottling(true)
        }, HURRY_MS).unref()
      )
    }
  }

  /** To one window (dropped when it is gone), or to all without an owner. */
  send(ch: string, payload: unknown, owner?: number): void {
    if (owner === undefined) this.broadcast(ch, payload)
    else this.byId(owner)?.webContents.send(ch, payload)
  }

  broadcast(ch: string, payload: unknown, except?: number): void {
    for (const { id, win } of this.open)
      if (id !== except && !win.isDestroyed()) win.webContents.send(ch, payload)
  }

  /**
   * Handlers registered after this know the window that called them, and the other windows
   * hear about saved changes. Must run before guardIpc, so a refused request tells nobody.
   */
  bindIpc(ipcMain: IpcMain): void {
    const handle = ipcMain.handle.bind(ipcMain)
    const on = ipcMain.on.bind(ipcMain)
    ipcMain.handle = (channel, fn) =>
      handle(channel, async (e, ...args) => {
        const r = await this.run(e.sender.id, () => fn(e, ...args))
        const kind = CONFIG_WRITES.get(channel)
        if (kind) this.broadcast(IPC.configChanged, kind, e.sender.id)
        return r
      })
    ipcMain.on = (channel, fn) =>
      on(channel, (e, ...args) => this.run(e.sender.id, () => fn(e, ...args)))
  }

  private byId(id: number | null): BrowserWindow | null {
    const w = this.open.find((x) => x.id === id)?.win
    return w && !w.isDestroyed() ? w : null
  }
}

/**
 * Which window's tabs are kept for the next start: the oldest open one. When it closes, the
 * next window's last saved tabs take its place.
 */
export class SessionKeeper {
  private readonly layouts = new Map<number, unknown>()

  constructor(
    private readonly primary: () => number | null,
    private readonly write: (layout: unknown) => void
  ) {}

  save(id: number, layout: unknown): void {
    // null: restoring is off, so nothing may stay on disk.
    if (layout === null) {
      this.layouts.clear()
      this.write(null)
      return
    }
    this.layouts.set(id, layout)
    if (this.primary() === id) this.write(layout)
  }

  /** After window `id` closed; `quitting` keeps what is on disk. */
  closed(id: number, wasPrimary: boolean, quitting: boolean): void {
    this.layouts.delete(id)
    const next = this.primary()
    if (quitting || !wasPrimary || next === null) return
    const layout = this.layouts.get(next)
    if (layout !== undefined) this.write(layout)
  }
}
