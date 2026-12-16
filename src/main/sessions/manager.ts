import type { SFTPWrapper } from 'ssh2'
import { randomUUID } from 'node:crypto'
import { IPC } from '../../shared/ipc'
import type { Session } from './types'
import type { SessionLog } from './sessionLog'

export const MAX_SESSIONS = 64

export class SessionManager {
  private sessions = new Map<string, Session>()

  constructor(private emit: (ch: string, payload: unknown) => void) {}

  private logs = new Map<string, SessionLog>()

  /**
   * `log`, when given, records the session's output until it ends. `notice` is a
   * line shown in the terminal first (e.g. why logging could not start).
   */
  add(s: Session, log?: SessionLog | null, notice?: string | null): string {
    const id = randomUUID()
    this.sessions.set(id, s)
    if (log) this.logs.set(id, log)
    if (notice) {
      setImmediate(() =>
        this.emit(IPC.data, { id, data: `\x1b[33m[fuyplex] ${notice}\x1b[0m\r\n` })
      )
    }
    s.onData((data) => {
      this.emit(IPC.data, { id, data })
      log?.write(data)
    })
    s.onExit((code) => {
      log?.close()
      this.logs.delete(id)
      this.sessions.delete(id)
      this.emit(IPC.exit, { id, code })
    })
    return id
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
    this.sessions.get(id)?.close()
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

  closeAll(): void {
    for (const s of [...this.sessions.values()]) s.close()
    // Exit events arrive later (or never, when quitting): finish every log now.
    for (const l of this.logs.values()) l.close()
    this.logs.clear()
  }

  /** Shows a line in a session's terminal. */
  notice(id: string, text: string): void {
    if (this.sessions.has(id))
      this.emit(IPC.data, { id, data: `\x1b[33m[fuyplex] ${text}\x1b[0m\r\n` })
  }
}
