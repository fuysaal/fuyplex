import net from 'node:net'
import { randomUUID } from 'node:crypto'
import type { Client, ClientChannel } from 'ssh2'
import type { Forward } from '../../shared/types'
import type { TunnelInfo } from '../../shared/tunnel'
export type { TunnelInfo }

/** Status lines shown in the terminal ("forwarding …", "could not forward …"). */
export type Report = (text: string, ok: boolean) => void

/** A SOCKS client that has not finished its CONNECT request by then is dropped. */
const SOCKS_HANDSHAKE_MS = 10_000

const pipeBoth = (a: net.Socket, b: ClientChannel): void => {
  a.pipe(b).pipe(a)
  const end = (): void => {
    a.destroy()
    b.destroy()
  }
  a.on('error', end)
  b.on('error', end)
  a.on('close', () => b.destroy())
  b.on('close', () => a.destroy())
}

/**
 * client.forwardOut throws synchronously once the connection is gone; a throw from a
 * socket handler would reach the main process. Report it as a failed channel instead.
 */
function forwardOut(
  client: Client,
  srcPort: number,
  host: string,
  port: number,
  cb: (err: Error | undefined, ch?: ClientChannel) => void
): void {
  try {
    client.forwardOut('127.0.0.1', srcPort, host, port, (err, ch) => cb(err, ch))
  } catch (err) {
    cb(err instanceof Error ? err : new Error(String(err)))
  }
}

/** Loopback listener whose accepted sockets are all destroyed by the returned stop(). */
function listenLocal(
  port: number,
  onConn: (s: net.Socket) => void,
  label: string,
  report: Report
): () => void {
  const open = new Set<net.Socket>()
  const srv = net.createServer((sock) => {
    open.add(sock)
    // An early reset (before the tunnel is up) must not become an uncaught error.
    sock.on('error', () => sock.destroy())
    sock.on('close', () => open.delete(sock))
    onConn(sock)
  })
  srv.on('error', (err: NodeJS.ErrnoException) => {
    const why =
      err.code === 'EADDRINUSE'
        ? 'port is in use'
        : err.code === 'EACCES'
          ? 'not allowed'
          : err.message
    report(`could not forward 127.0.0.1:${port} (${why})`, false)
  })
  // Loopback only: a tunnel must never be reachable from the network.
  srv.listen(port, '127.0.0.1', () => report(label, true))
  return () => {
    srv.close()
    for (const s of open) s.destroy()
    open.clear()
  }
}

/** ssh -L: connections to 127.0.0.1:bindPort go to host:port as seen from the server. */
function local(client: Client, f: Forward, report: Report): () => void {
  return listenLocal(
    f.bindPort,
    (sock) => {
      forwardOut(client, sock.remotePort ?? 0, f.host, f.port, (err, ch) => {
        if (err || !ch || sock.destroyed) {
          ch?.destroy()
          sock.destroy()
          return
        }
        pipeBoth(sock, ch)
      })
    },
    `forwarding 127.0.0.1:${f.bindPort} → ${f.host}:${f.port}`,
    report
  )
}

/** Parses a SOCKS5 CONNECT request; null when incomplete, 'bad' when invalid. */
export function parseSocksConnect(
  b: Buffer
): { host: string; port: number; size: number } | null | 'bad' {
  if (b.length < 5) return null
  if (b[0] !== 5 || b[1] !== 1) return 'bad'
  const atyp = b[3]
  let host: string
  let at: number
  if (atyp === 1) {
    if (b.length < 10) return null
    host = [...b.subarray(4, 8)].join('.')
    at = 8
  } else if (atyp === 3) {
    const len = b[4]
    if (len === 0) return 'bad'
    if (b.length < 5 + len + 2) return null
    host = b.subarray(5, 5 + len).toString('utf8')
    at = 5 + len
  } else if (atyp === 4) {
    if (b.length < 22) return null
    const parts: string[] = []
    for (let i = 4; i < 20; i += 2) parts.push(b.readUInt16BE(i).toString(16))
    host = parts.join(':')
    at = 20
  } else {
    return 'bad'
  }
  return { host, port: b.readUInt16BE(at), size: at + 2 }
}

/** ssh -D: a SOCKS5 proxy (no auth, CONNECT only) on 127.0.0.1:bindPort. */
function dynamic(client: Client, f: Forward, report: Report): () => void {
  return listenLocal(
    f.bindPort,
    (sock) => {
      let buf = Buffer.alloc(0)
      let greeted = false
      const timer = setTimeout(() => sock.destroy(), SOCKS_HANDSHAKE_MS)
      sock.on('close', () => clearTimeout(timer))
      const reply = (code: number): void => {
        sock.end(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]))
      }
      const onData = (d: Buffer): void => {
        buf = Buffer.concat([buf, d])
        if (buf.length > 1024) return void sock.destroy()
        if (!greeted) {
          if (buf.length < 2 || buf.length < 2 + buf[1]) return
          if (buf[0] !== 5) return void sock.destroy()
          const methods = buf.subarray(2, 2 + buf[1])
          buf = buf.subarray(2 + buf[1])
          if (!methods.includes(0)) {
            // Only "no authentication" is offered; nothing more is read from this client.
            sock.off('data', onData)
            return void sock.end(Buffer.from([5, 0xff]))
          }
          greeted = true
          sock.write(Buffer.from([5, 0]))
          if (buf.length === 0) return
        }
        const req = parseSocksConnect(buf)
        if (req === null) return
        sock.off('data', onData)
        // Hold anything sent after the request until the channel is open.
        sock.pause()
        clearTimeout(timer)
        if (req === 'bad') return reply(7)
        const rest = buf.subarray(req.size)
        forwardOut(client, sock.remotePort ?? 0, req.host, req.port, (err, ch) => {
          if (sock.destroyed) return void ch?.destroy()
          if (err || !ch) return reply(5)
          sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
          if (rest.length > 0) ch.write(rest)
          pipeBoth(sock, ch)
          sock.resume()
        })
      }
      sock.on('data', onData)
    },
    `SOCKS proxy on 127.0.0.1:${f.bindPort}`,
    report
  )
}

/** ssh -R: bindPort on the server comes back to host:port as seen from this PC. */
function remote(client: Client, f: Forward, report: Report): () => void {
  let active = false
  const open = new Set<net.Socket>()
  try {
    client.forwardIn('localhost', f.bindPort, (err) => {
      if (err) return report(`could not forward server port ${f.bindPort} (${err.message})`, false)
      active = true
      report(`forwarding server localhost:${f.bindPort} → ${f.host}:${f.port}`, true)
    })
  } catch (err) {
    report(`could not forward server port ${f.bindPort} (${String(err)})`, false)
  }
  const onConn = (
    info: { destPort: number },
    accept: () => ClientChannel,
    reject: () => void
  ): void => {
    if (info.destPort !== f.bindPort) return
    const sock = net.connect(f.port, f.host)
    open.add(sock)
    sock.on('close', () => open.delete(sock))
    // Before the local service answers, a failure refuses the channel. After that
    // the channel is accepted, and reject() on it would break the whole session.
    const refuse = (): void => {
      sock.destroy()
      reject()
    }
    sock.once('error', refuse)
    sock.once('connect', () => {
      sock.off('error', refuse)
      pipeBoth(sock, accept())
    })
  }
  client.on('tcp connection', onConn)
  return () => {
    client.off('tcp connection', onConn)
    for (const s of open) s.destroy()
    open.clear()
    if (active) {
      try {
        client.unforwardIn('localhost', f.bindPort, () => {})
      } catch {
        /* connection already gone */
      }
    }
  }
}

/** Every forward of every open session, for the Tunnels panel. */
const registry = new Map<string, { info: TunnelInfo; stop: () => void }>()

export const listTunnels = (): TunnelInfo[] => [...registry.values()].map((r) => ({ ...r.info }))

/** Stops one forward; the session stays connected. */
export function closeTunnel(id: string): boolean {
  const r = registry.get(id)
  if (!r) return false
  registry.delete(id)
  try {
    r.stop()
  } catch {
    /* already closed */
  }
  return true
}

/** Starts every forward of a session; the returned function stops them. */
export function startForwards(
  client: Client,
  forwards: readonly Forward[],
  report: Report,
  owner = ''
): () => void {
  const ids: string[] = []
  for (const f of forwards) {
    const id = randomUUID()
    const info: TunnelInfo = {
      id,
      owner,
      type: f.type,
      bindPort: f.bindPort,
      host: f.host,
      port: f.port,
      state: 'starting',
      message: '',
      since: Date.now()
    }
    const track: Report = (text, ok) => {
      info.state = ok ? 'up' : 'failed'
      info.message = text
      report(text, ok)
    }
    const stop =
      f.type === 'L'
        ? local(client, f, track)
        : f.type === 'D'
          ? dynamic(client, f, track)
          : remote(client, f, track)
    registry.set(id, { info, stop })
    ids.push(id)
  }
  return () => {
    for (const id of ids) closeTunnel(id)
  }
}
