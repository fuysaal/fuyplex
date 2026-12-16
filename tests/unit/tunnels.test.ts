import { loopbackRefuses } from '../helpers/loopback'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { utils } from 'ssh2'
import { KnownHosts } from '../../src/main/store/knownHosts'
import { createSshSession, type SshOptions } from '../../src/main/sessions/ssh'
import type { Session } from '../../src/main/sessions/types'
import { startSftpServer, type SftpTestServer } from '../helpers/sftpServer'

let dir: string
let servers: SftpTestServer[] = []
let echo: net.Server
let echoPort: number
let session: Session | null = null

const key = (): string => utils.generateKeyPairSync('ecdsa', { bits: 256 }).private

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-tun-'))
  echo = net.createServer((s) => s.on('data', (d) => s.write('echo:' + d.toString())))
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r))
  echoPort = (echo.address() as net.AddressInfo).port
})
afterEach(async () => {
  session?.close()
  session = null
  await Promise.all(servers.map((s) => s.close()))
  servers = []
  echo.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

async function server(): Promise<SftpTestServer> {
  const s = await startSftpServer({
    root: path.join(dir, 'r' + servers.length),
    user: 'u',
    password: 'pw',
    hostKey: key()
  })
  servers.push(s)
  return s
}

const freePort = async (): Promise<number> => {
  const s = net.createServer()
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const p = (s.address() as net.AddressInfo).port
  await new Promise((r) => s.close(r))
  return p
}

function open(opts: Partial<SshOptions> & { port: number }): { out: () => string } {
  let out = ''
  session = createSshSession(
    {
      host: '127.0.0.1',
      username: 'u',
      auth: 'password',
      keyPath: null,
      secret: 'pw',
      cols: 80,
      rows: 24,
      ...opts
    },
    {
      knownHosts: new KnownHosts(path.join(dir, 'known_hosts')),
      prompts: { verifyHostKey: async () => true, askSecret: async () => null },
      readFile: (f) => fs.readFileSync(f)
    }
  )
  session.onData((d) => (out += d))
  return { out: () => out }
}

const roundTrip = (port: number, payload: Buffer | string, socks?: Buffer): Promise<string> =>
  new Promise((resolve, reject) => {
    const c = net.connect(port, '127.0.0.1')
    let buf = Buffer.alloc(0)
    let stage = socks ? 0 : 2
    c.on('connect', () => (socks ? c.write(Buffer.from([5, 1, 0])) : c.write(payload)))
    c.on('data', (d) => {
      if (stage === 0) {
        stage = 1
        c.write(socks!)
        return
      }
      if (stage === 1) {
        stage = 2
        c.write(payload)
        return
      }
      buf = Buffer.concat([buf, d])
      if (buf.toString().includes('echo:')) {
        c.end()
        resolve(buf.toString())
      }
    })
    c.on('error', reject)
    setTimeout(() => reject(new Error('timeout')), 8000)
  })

test('local forward (-L) reaches a service behind the server', async () => {
  const s = await server()
  const bind = await freePort()
  const t = open({
    port: s.port,
    forwards: [{ type: 'L', bindPort: bind, host: '127.0.0.1', port: echoPort }]
  })
  await expect.poll(t.out, { timeout: 10000 }).toContain(`forwarding 127.0.0.1:${bind}`)
  expect(await roundTrip(bind, 'hi')).toBe('echo:hi')
})

test('dynamic forward (-D) is a SOCKS5 proxy through the server', async () => {
  const s = await server()
  const bind = await freePort()
  const t = open({ port: s.port, forwards: [{ type: 'D', bindPort: bind, host: '', port: 0 }] })
  await expect.poll(t.out, { timeout: 10000 }).toContain(`SOCKS proxy on 127.0.0.1:${bind}`)
  const req = Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, echoPort >> 8, echoPort & 255])
  expect(await roundTrip(bind, 'x', req)).toBe('echo:x')
})

test('a busy local port is reported and the session keeps running', async () => {
  const s = await server()
  const t = open({
    port: s.port,
    forwards: [{ type: 'L', bindPort: echoPort, host: 'x', port: 1 }]
  })
  await expect.poll(t.out, { timeout: 10000 }).toMatch(/could not forward .*in use/)
  await expect.poll(t.out, { timeout: 10000 }).toContain('READY')
})

test('jump host: the target is reached through the first server', async () => {
  const jump = await server()
  const target = await server()
  const t = open({
    port: target.port,
    jump: {
      host: '127.0.0.1',
      port: jump.port,
      username: 'u',
      auth: 'password',
      keyPath: null,
      secret: 'pw'
    }
  })
  await expect.poll(t.out, { timeout: 15000 }).toContain('READY')
  expect(t.out()).toContain(`via u@127.0.0.1:${jump.port}`)
})

test('a failing jump host ends the session with its reason', async (ctx) => {
  if (!(await loopbackRefuses())) ctx.skip()
  const target = await server()
  const t = open({
    port: target.port,
    jump: {
      host: '127.0.0.1',
      port: 1,
      username: 'u',
      auth: 'password',
      keyPath: null,
      secret: 'pw'
    }
  })
  await expect.poll(t.out, { timeout: 15000 }).toMatch(/jump host/)
})

test('remote forward (-R) brings a server port back to this PC', async () => {
  const s = await server()
  const bind = await freePort()
  const t = open({
    port: s.port,
    forwards: [{ type: 'R', bindPort: bind, host: '127.0.0.1', port: echoPort }]
  })
  await expect.poll(t.out, { timeout: 10000 }).toContain(`forwarding server localhost:${bind}`)
  expect(await roundTrip(bind, 'back')).toBe('echo:back')
})

test('forward listeners are closed when the session ends', async () => {
  const s = await server()
  const bind = await freePort()
  const t = open({
    port: s.port,
    forwards: [{ type: 'L', bindPort: bind, host: '127.0.0.1', port: echoPort }]
  })
  await expect.poll(t.out, { timeout: 10000 }).toContain(`forwarding 127.0.0.1:${bind}`)
  session!.close()
  session = null
  await expect
    .poll(
      () =>
        new Promise<boolean>((resolve) => {
          const c = net.connect(bind, '127.0.0.1')
          c.on('connect', () => {
            c.destroy()
            resolve(true)
          })
          c.on('error', () => resolve(false))
        }),
      { timeout: 5000 }
    )
    .toBe(false)
})

test('a SOCKS client that never sends CONNECT is dropped, the proxy keeps working', async () => {
  const s = await server()
  const bind = await freePort()
  const t = open({ port: s.port, forwards: [{ type: 'D', bindPort: bind, host: '', port: 0 }] })
  await expect.poll(t.out, { timeout: 10000 }).toContain('SOCKS proxy')
  const junk = net.connect(bind, '127.0.0.1')
  junk.on('error', () => {})
  junk.write(Buffer.from([4, 1, 0, 80]))
  const req = Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, echoPort >> 8, echoPort & 255])
  expect(await roundTrip(bind, 'ok', req)).toBe('echo:ok')
  junk.destroy()
})

test('jump chains: a jump host that itself needs a jump host is reached through it', async () => {
  const outer = await server()
  const middle = await server()
  const target = await server()
  const login = {
    host: '127.0.0.1',
    username: 'u',
    auth: 'password' as const,
    keyPath: null,
    secret: 'pw'
  }
  const t = open({
    port: target.port,
    jump: { ...login, port: middle.port, jump: { ...login, port: outer.port } }
  })
  await expect.poll(t.out, { timeout: 20000 }).toContain('READY')
  expect(t.out()).toContain(`via via u@127.0.0.1:${outer.port}`)
})

test('the tunnel registry lists forwards and closes one without the others', async () => {
  const {
    listTunnels,
    closeTunnel,
    startForwards: start
  } = await import('../../src/main/sessions/tunnels')
  const fake = {
    on: () => {},
    off: () => {},
    forwardOut: () => {},
    forwardIn: () => {},
    unforwardIn: () => {}
  }
  const net = await import('node:net')
  const free = (): Promise<number> =>
    new Promise((r) => {
      const s = net.createServer().listen(0, '127.0.0.1', () => {
        const p = (s.address() as import('node:net').AddressInfo).port
        s.close(() => r(p))
      })
    })
  const [p1, p2] = [await free(), await free()]
  const stop = start(
    fake as never,
    [
      { type: 'L', bindPort: p1, host: 'a', port: 1 },
      { type: 'D', bindPort: p2, host: '', port: 0 }
    ],
    () => {},
    'me@srv:22'
  )
  await expect
    .poll(() => listTunnels().filter((t) => t.owner === 'me@srv:22' && t.state === 'up').length)
    .toBe(2)
  const first = listTunnels().find((t) => t.bindPort === p1)!
  expect(closeTunnel(first.id)).toBe(true)
  expect(listTunnels().some((t) => t.bindPort === p1)).toBe(false)
  expect(listTunnels().some((t) => t.bindPort === p2)).toBe(true)
  stop()
  expect(listTunnels().some((t) => t.owner === 'me@srv:22')).toBe(false)
})
