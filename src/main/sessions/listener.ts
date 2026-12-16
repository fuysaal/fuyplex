import net from 'node:net'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'
import type { Session } from './types'

export type ListenerBind = '127.0.0.1' | '0.0.0.0'

export interface Connection {
  connId: string
  port: number
  /** remote ip:port of the target. */
  remote: string
  at: number
  /**
   * True on a port open to the network: anyone who reaches it could be talking to us,
   * so the user accepts or rejects the shell before it gets a tab.
   */
  approval: boolean
}

/** Session over a raw socket (a caught reverse shell). Early bytes are buffered. */
function socketSession(sock: net.Socket): Session & { setSize(c: number, r: number): void } {
  const text = new StringDecoder('utf8')
  let onData: ((d: string) => void) | null = null
  const buffer: string[] = []
  const exitCbs: Array<(code: number | null) => void> = []
  let ended = false
  const emit = (d: string): void => {
    if (!d) return
    if (onData) onData(d)
    else if (buffer.length < 2000) buffer.push(d)
  }
  const end = (code: number | null): void => {
    if (ended) return
    ended = true
    for (const cb of exitCbs) cb(code)
  }
  sock.setNoDelay(true)
  sock.on('data', (b: Buffer) => emit(text.write(b)))
  sock.on('error', () => emit('\r\n\x1b[31m[fuyplex] connection error\x1b[0m\r\n'))
  sock.on('close', () => {
    emit('\r\n\x1b[2m[fuyplex] the shell closed the connection\x1b[0m\r\n')
    end(0)
  })
  return {
    write: (d) => {
      if (!ended) sock.write(Buffer.from(d, 'utf8'))
    },
    // A raw socket has no window size; the stty upgrade sets it on the target.
    resize: () => {},
    setSize: () => {},
    close: () => {
      sock.destroy()
      end(null)
    },
    onData: (cb) => {
      onData = cb
      const pending = buffer.splice(0)
      if (pending.length) setImmediate(() => pending.forEach((d) => cb(d)))
    },
    onExit: (cb) => {
      exitCbs.push(cb)
    },
    cwd: async () => null
  } as Session & { setSize(c: number, r: number): void }
}

/**
 * Listens for incoming shells (reverse-shell catchers). Binds the given port;
 * each connection becomes a pending session the renderer attaches to a tab.
 */
export class ListenerManager {
  private servers = new Map<number, { server: net.Server; bind: ListenerBind }>()
  private pending = new Map<string, Session & { setSize(c: number, r: number): void }>()
  private conns = new Map<string, Connection>()

  constructor(private onConnection: (c: Connection) => void) {}

  /** Port 1-65535, bind '127.0.0.1' (local only) or '0.0.0.0' (reachable from the network). */
  /** `ask`: the user accepts each shell first; always on for a port open to the network. */
  start(port: number, bind: string, ask = false): Promise<void> {
    const b = bind as ListenerBind
    const approval = ask || b === '0.0.0.0'
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      return Promise.reject(new Error('INVALID_ARGS'))
    if (bind !== '127.0.0.1' && bind !== '0.0.0.0') return Promise.reject(new Error('INVALID_ARGS'))
    const open = this.servers.get(port)
    if (open) return open.bind === b ? Promise.resolve() : Promise.reject(new Error('PORT_IN_USE'))
    return new Promise((resolve, reject) => {
      const server = net.createServer((sock) => this.accept(port, approval, sock))
      server.once('error', (err: NodeJS.ErrnoException) =>
        reject(new Error(err.code === 'EADDRINUSE' ? 'PORT_IN_USE' : err.message))
      )
      server.listen(port, bind, () => {
        server.removeAllListeners('error')
        server.on('error', () => {})
        this.servers.set(port, { server, bind: b })
        resolve()
      })
    })
  }

  private accept(port: number, approval: boolean, sock: net.Socket): void {
    const connId = randomUUID()
    const remote = `${(sock.remoteAddress ?? '?').replace(/^::ffff:/, '')}:${sock.remotePort ?? '?'}`
    const conn: Connection = { connId, port, remote, at: Date.now(), approval }
    this.pending.set(connId, socketSession(sock))
    this.conns.set(connId, conn)
    // Drop a connection nobody attaches to within 5 minutes.
    setTimeout(() => {
      if (this.pending.has(connId)) {
        this.pending.get(connId)!.close()
        this.pending.delete(connId)
        this.conns.delete(connId)
      }
    }, 300_000).unref?.()
    this.onConnection(conn)
  }

  /** Closes a waiting shell the user did not accept. False when it is no longer waiting. */
  reject(connId: string): boolean {
    const s = this.pending.get(connId)
    if (!s) return false
    s.close()
    this.pending.delete(connId)
    this.conns.delete(connId)
    return true
  }

  /** This PC's IPv4 addresses (no loopback): what a target's reverse shell points at. */
  static addresses(): string[] {
    const out: string[] = []
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list ?? []) {
        if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
          out.push(a.address)
      }
    }
    return out
  }

  /** Hands the buffered session to the caller (the SessionManager) once. */
  take(connId: string, cols: number, rows: number): Session | null {
    const s = this.pending.get(connId)
    if (!s) return null
    this.pending.delete(connId)
    this.conns.delete(connId)
    s.setSize(cols, rows)
    return s
  }

  stop(port: number): void {
    this.servers.get(port)?.server.close()
    this.servers.delete(port)
  }

  list(): { ports: { port: number; bind: ListenerBind }[]; connections: Connection[] } {
    return {
      ports: [...this.servers.entries()]
        .sort(([a], [b]) => a - b)
        .map(([port, { bind }]) => ({ port, bind })),
      connections: [...this.conns.values()]
    }
  }

  closeAll(): void {
    for (const s of this.servers.values()) s.server.close()
    this.servers.clear()
    for (const s of this.pending.values()) s.close()
    this.pending.clear()
    this.conns.clear()
  }
}

/** Target-side commands that turn a raw shell into a full PTY of the given size. */
export function upgradeCommands(cols: number, rows: number): { spawn: string; settle: string } {
  const c = Math.max(1, Math.min(9999, Math.floor(cols)))
  const r = Math.max(1, Math.min(9999, Math.floor(rows)))
  return {
    spawn:
      'python3 -c \'import pty;pty.spawn("/bin/bash")\' 2>/dev/null || ' +
      'python -c \'import pty;pty.spawn("/bin/bash")\' 2>/dev/null || ' +
      'script -qc /bin/bash /dev/null 2>/dev/null || /bin/bash -i',
    settle: `export TERM=xterm-256color; stty rows ${r} cols ${c} 2>/dev/null; reset 2>/dev/null; echo fuyplex-upgraded`
  }
}
