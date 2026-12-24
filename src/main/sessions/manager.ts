import type { SFTPWrapper } from 'ssh2'
import { randomUUID } from 'node:crypto'
import { IPC } from '../../shared/ipc'
import type { Session } from './types'
import type { SessionLog } from './sessionLog'

export const MAX_SESSIONS = 64

/** Output kept for a session between two windows; beyond this the oldest is dropped. */
const HELD_MAX = 8 * 1024 * 1024
/** A window that never claims its sessions gets their output anyway. */
const HELD_MS = 30_000

/**
 * Output on its way to the screen, in characters. Past the first number the session is
 * paused, below the second it goes on. Without this a flood (`yes`, a huge log) piles up
 * in the window and Ctrl+C is only seen after all of it.
 */
export const PAUSE_ABOVE = 384 * 1024
export const RESUME_BELOW = 128 * 1024

type Held = {
  owner: number | undefined
  events: { ch: string; payload: unknown; size: number }[]
  size: number
  timer: NodeJS.Timeout
}

export class SessionManager {
  private sessions = new Map<string, Session>()

  /** `owner` names the window a request belongs to; without it events go to every window. */
  constructor(
    private emit: (ch: string, payload: unknown, owner?: number) => void,
    private owner: () => number | undefined = () => undefined,
    /** A window that cannot keep up with its output (called at every pause). */
    private behind: (owner: number | undefined) => void = () => {}
  ) {}

  /** Session id → output sent to its window and not on screen yet. */
  private unseen = new Map<string, { chars: number; paused: boolean }>()

  /** Session id → the window it was opened in. */
  private owners = new Map<string, number>()

  /** Session id → what it was opened from (see `split`). */
  private origins = new Map<string, string>()

  private logs = new Map<string, SessionLog>()

  /** Sessions on their way to another window (see `hold`). */
  private held = new Map<string, Held>()

  /**
   * `log`, when given, records the session's output until it ends. `notice` is a
   * line shown in the terminal first (e.g. why logging could not start). `origin`
   * names the host it belongs to, for `split`.
   */
  add(s: Session, log?: SessionLog | null, notice?: string | null, origin?: string): string {
    const id = randomUUID()
    this.sessions.set(id, s)
    this.unseen.set(id, { chars: 0, paused: false })
    const owner = this.owner()
    if (owner !== undefined) this.owners.set(id, owner)
    if (origin !== undefined) this.origins.set(id, origin)
    if (log) this.logs.set(id, log)
    if (notice) {
      setImmediate(() =>
        this.tell(IPC.data, id, { id, data: `\x1b[33m[fuyplex] ${notice}\x1b[0m\r\n` })
      )
    }
    s.onData((data) => {
      this.tell(IPC.data, id, { id, data })
      log?.write(data)
    })
    if (log) s.onHidden?.((data) => log.write(data))
    s.onExit((code) => {
      log?.close()
      this.logs.delete(id)
      this.sessions.delete(id)
      this.unseen.delete(id)
      this.tell(IPC.exit, id, { id, code })
      this.owners.delete(id)
      this.origins.delete(id)
    })
    return id
  }

  /** Sends an event of session `id` to the window it is in now, or keeps it while held. */
  private tell(ch: string, id: string, payload: unknown): void {
    const h = this.held.get(id)
    const size = ch === IPC.data ? (payload as { data: string }).data.length : 0
    if (size) this.track(id, size)
    if (!h) return this.send(ch, payload, this.owners.get(id))
    h.events.push({ ch, payload, size })
    h.size += size
    while (h.size > HELD_MAX && h.events.length > 1) h.size -= h.events.shift()!.size
  }

  /** `by` more characters are on their way (negative: arrived on screen). */
  private track(id: string, by: number): void {
    const u = this.unseen.get(id)
    if (!u) return
    u.chars = Math.max(0, u.chars + by)
    if (!u.paused && u.chars > PAUSE_ABOVE) {
      u.paused = true
      this.sessions.get(id)?.pause?.()
      this.behind(this.owners.get(id))
    } else if (u.paused && u.chars < RESUME_BELOW) {
      u.paused = false
      this.sessions.get(id)?.resume?.()
    }
  }

  /** The asking window has shown `chars` more characters of session `id`. */
  shown(id: string, chars: number): void {
    if (chars > 0 && this.owners.get(id) === this.owner()) this.track(id, -chars)
  }

  /** Ends a session; a paused one could not report its end. */
  private end(id: string, s: Session): void {
    const u = this.unseen.get(id)
    if (u?.paused) s.resume?.()
    this.unseen.delete(id)
    s.close()
  }

  private send(ch: string, payload: unknown, owner?: number): void {
    if (owner === undefined) this.emit(ch, payload)
    else this.emit(ch, payload, owner)
  }

  /**
   * Keeps the output of these sessions back until `claim`: their tab is moving to another
   * window. False, and nothing held, unless the asking window has all of them.
   */
  hold(ids: string[]): boolean {
    const owner = this.owner()
    if (!ids.every((id) => this.sessions.has(id) && this.owners.get(id) === owner)) return false
    if (ids.some((id) => this.held.has(id))) return false
    for (const id of ids) {
      const timer = setTimeout(() => this.letGo(id), HELD_MS)
      timer.unref()
      this.held.set(id, { owner, events: [], size: 0, timer })
    }
    return true
  }

  /** Gives held sessions of the asking window to window `to`; they stay held. */
  handOver(ids: string[], to: number): void {
    const from = this.owner()
    for (const id of ids) {
      const h = this.held.get(id)
      if (!h || h.owner !== from) continue
      h.owner = to
      if (this.sessions.has(id)) this.owners.set(id, to)
    }
  }

  /** The asking window is ready for these sessions: what was held follows in order. */
  claim(ids: string[]): void {
    const owner = this.owner()
    for (const id of ids) if (this.held.get(id)?.owner === owner) this.letGo(id)
  }

  private letGo(id: string): void {
    const h = this.held.get(id)
    if (!h) return
    clearTimeout(h.timer)
    this.held.delete(id)
    // What the window before did not get to show is not coming back: count anew.
    const u = this.unseen.get(id)
    if (u) this.track(id, h.size - u.chars)
    for (const e of h.events) this.send(e.ch, e.payload, h.owner)
  }

  /** Open terminals and connections of one window. */
  countOf(owner: number): number {
    return [...this.owners.values()].filter((o) => o === owner).length
  }

  /** Open terminals and connections. */
  get count(): number {
    return this.sessions.size
  }

  get full(): boolean {
    return this.sessions.size >= MAX_SESSIONS
  }

  has(id: string): boolean {
    return this.sessions.has(id)
  }

  write(id: string, d: string): void {
    this.sessions.get(id)?.write(d)
  }

  resize(id: string, cols: number, rows: number): void {
    this.sessions.get(id)?.resize(cols, rows)
    this.logs.get(id)?.resize?.(cols, rows)
  }

  close(id: string): void {
    const s = this.sessions.get(id)
    if (s) this.end(id, s)
  }

  /**
   * A new terminal on the connection of session `id`, or null when it cannot share one.
   * Only for the window that owns the session, and only for the same `origin`.
   */
  split(
    id: string,
    origin: string,
    size: { cols: number; rows: number },
    startIn?: string
  ): Session | null {
    if (this.origins.get(id) !== origin || this.owners.get(id) !== this.owner()) return null
    return this.sessions.get(id)?.split?.(size, startIn) ?? null
  }

  /** Opens SFTP on a terminal's own SSH connection; throws NOT_SSH / NOT_READY. */
  sftpOpener(id: string): () => Promise<SFTPWrapper> {
    const s = this.sessions.get(id)
    if (!s) throw new Error('NOT_READY')
    const open = s.openSftp
    if (!open) throw new Error('NOT_SSH')
    return () => open()
  }

  /** Round trip to the server in ms (SSH sessions), else null. */
  async latency(id: string): Promise<number | null> {
    const s = this.sessions.get(id)
    return s?.latency ? s.latency() : null
  }

  /** Current folder of a session, when it can tell (see Session.cwd). */
  async cwd(id: string): Promise<string | null> {
    const s = this.sessions.get(id)
    return s?.cwd ? s.cwd() : null
  }

  /** The file a path printed by a session means here (see Session.fileOf). */
  async fileOf(id: string, path: string, cwd: string | null): Promise<string | null> {
    const s = this.sessions.get(id)
    return s?.fileOf ? s.fileOf(path, cwd) : null
  }

  /** Every session, or only those of one window. */
  closeAll(owner?: number): void {
    const mine = (id: string): boolean => owner === undefined || this.owners.get(id) === owner
    for (const [id, s] of [...this.sessions]) if (mine(id)) this.end(id, s)
    // Exit events arrive later (or never, when quitting): finish every log now.
    for (const [id, l] of [...this.logs]) {
      if (!mine(id)) continue
      l.close()
      this.logs.delete(id)
    }
  }

  /** Shows a line in a session's terminal. */
  notice(id: string, text: string): void {
    if (this.sessions.has(id))
      this.tell(IPC.data, id, { id, data: `\x1b[33m[fuyplex] ${text}\x1b[0m\r\n` })
  }
}
