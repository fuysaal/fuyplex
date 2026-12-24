import net from 'node:net'
import { spawn } from 'node:child_process'
import { Duplex } from 'node:stream'
import { requireProgram } from '../programPath'
import type { ProxySpec } from '../../shared/types'

/**
 * How an SSH connection reaches its server when it cannot go direct: a SOCKS5 proxy,
 * an HTTP proxy (CONNECT), or a local command whose stdin/stdout carry the connection
 * (OpenSSH's ProxyCommand: ncat --proxy-auth, cloudflared, corkscrew, ...).
 */

const TIMEOUT_MS = 15_000

function connectTcp(host: string, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host, port })
    s.setTimeout(TIMEOUT_MS, () => s.destroy(new Error('PROXY_TIMEOUT')))
    s.once('error', reject)
    s.once('connect', () => {
      s.removeListener('error', reject)
      resolve(s)
    })
  })
}

/** Reads until `done(buffer)` returns a length to consume; the rest is put back. */
function readUntil(s: net.Socket, done: (b: Buffer) => number | null): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0)
    const onData = (d: Buffer): void => {
      buf = Buffer.concat([buf, d])
      if (buf.length > 64 * 1024) return finish(new Error('PROXY_BAD_REPLY'))
      const n = done(buf)
      if (n === null) return
      s.removeListener('data', onData)
      s.removeListener('error', finish)
      s.removeListener('close', onClose)
      s.pause()
      if (buf.length > n) s.unshift(buf.subarray(n))
      resolve(buf.subarray(0, n))
    }
    const onClose = (): void => finish(new Error('PROXY_CLOSED'))
    const finish = (err: Error): void => {
      s.removeListener('data', onData)
      s.destroy()
      reject(err)
    }
    s.on('data', onData)
    s.once('error', finish)
    s.once('close', onClose)
    // A socket paused by an earlier read does not flow again just because of a listener.
    s.resume()
  })
}

const SOCKS_ERRORS: Record<number, string> = {
  1: 'general failure',
  2: 'not allowed by the proxy',
  3: 'network unreachable',
  4: 'host unreachable',
  5: 'connection refused',
  6: 'TTL expired',
  7: 'command not supported',
  8: 'address type not supported'
}

export async function socks5(
  proxyHost: string,
  proxyPort: number,
  host: string,
  port: number
): Promise<net.Socket> {
  const s = await connectTcp(proxyHost, proxyPort)
  s.write(Buffer.from([5, 1, 0]))
  const hello = await readUntil(s, (b) => (b.length >= 2 ? 2 : null))
  if (hello[0] !== 5 || hello[1] !== 0) {
    s.destroy()
    throw new Error('the SOCKS proxy wants a login (use a ProxyCommand such as ncat --proxy-auth)')
  }
  const name = Buffer.from(host, 'utf8')
  if (name.length > 255) throw new Error('host name too long for SOCKS')
  s.write(
    Buffer.concat([
      Buffer.from([5, 1, 0, 3, name.length]),
      name,
      Buffer.from([port >> 8, port & 255])
    ])
  )
  const reply = await readUntil(s, (b) => {
    if (b.length < 5) return null
    const len = b[3] === 1 ? 4 : b[3] === 4 ? 16 : b[3] === 3 ? 1 + b[4] : -1
    if (len < 0) return 4
    return b.length >= 4 + len + 2 ? 4 + len + 2 : null
  })
  if (reply[1] !== 0) {
    s.destroy()
    throw new Error(`SOCKS proxy: ${SOCKS_ERRORS[reply[1]] ?? 'refused'}`)
  }
  s.setTimeout(0)
  s.resume()
  return s
}

export async function httpConnect(
  proxyHost: string,
  proxyPort: number,
  host: string,
  port: number
): Promise<net.Socket> {
  const s = await connectTcp(proxyHost, proxyPort)
  const target = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`
  s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nUser-Agent: Fuyplex\r\n\r\n`)
  const head = await readUntil(s, (b) => {
    const i = b.indexOf('\r\n\r\n')
    return i < 0 ? null : i + 4
  })
  const status = /^HTTP\/1\.[01] (\d{3})/.exec(head.toString('latin1'))
  if (!status || status[1] !== '200') {
    s.destroy()
    const code = status?.[1]
    throw new Error(
      code === '407'
        ? 'the HTTP proxy wants a login (use a ProxyCommand such as ncat --proxy-auth)'
        : `HTTP proxy answered ${code ?? 'something unexpected'}`
    )
  }
  s.setTimeout(0)
  s.resume()
  return s
}

/** Splits a command line into words ("..." groups words; no shell is involved). */
export function splitCommand(cmd: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  let any = false
  for (const ch of cmd) {
    if (ch === '"') {
      quoted = !quoted
      any = true
    } else if (/\s/.test(ch) && !quoted) {
      if (any) out.push(cur)
      cur = ''
      any = false
    } else {
      cur += ch
      any = true
    }
  }
  if (any) out.push(cur)
  return out
}

/** %h and %p become the server's host and port; %% is a percent sign. */
export const expandCommand = (words: string[], host: string, port: number): string[] =>
  words.map((w) =>
    w.replace(/%(%|h|p)/g, (_m, c: string) => (c === 'h' ? host : c === 'p' ? String(port) : '%'))
  )

export function commandStream(command: string, host: string, port: number): Duplex {
  const [exe, ...args] = expandCommand(splitCommand(command), host, port)
  if (!exe) throw new Error('empty proxy command')
  // Started directly (no shell), so the server name cannot add commands.
  const child = spawn(requireProgram(exe), args, {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true
  })
  const d = Duplex.from({ readable: child.stdout, writable: child.stdin })
  child.once('error', (e) => d.destroy(e))
  child.once('exit', () => d.push(null))
  d.once('close', () => child.kill())
  // Destroying a duplexified stream emits AbortError; with no listener left (ssh2 has
  // detached after closing) that would crash the main process.
  d.on('error', () => {})
  return d
}

/** A stream to `host:port` through `proxy`. */
export async function openProxy(proxy: ProxySpec, host: string, port: number): Promise<Duplex> {
  if (proxy.type === 'command') return commandStream(proxy.command, host, port)
  return proxy.type === 'socks5'
    ? socks5(proxy.host, proxy.port, host, port)
    : httpConnect(proxy.host, proxy.port, host, port)
}
