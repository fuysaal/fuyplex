import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { utils } from 'ssh2'
import {
  commandStream,
  expandCommand,
  httpConnect,
  socks5,
  splitCommand
} from '../../src/main/sessions/proxy'
import { createSftpSession } from '../../src/main/sftp/session'
import { KnownHosts } from '../../src/main/store/knownHosts'
import { startSftpServer, type SftpTestServer } from '../helpers/sftpServer'

const listen = (s: net.Server): Promise<number> =>
  new Promise((r) => s.listen(0, '127.0.0.1', () => r((s.address() as net.AddressInfo).port)))

let echoPort = 0
// A peer that resets at teardown must not become an uncaught error of the test run.
const quiet = (s: net.Socket): net.Socket => s.on('error', () => {})
const echo = net.createServer((c) => quiet(c).pipe(c))
const seen: string[] = []
// Minimal SOCKS5 (no auth, CONNECT by name) and HTTP CONNECT proxies.
const socks = net.createServer((c) => {
  quiet(c)
  c.once('data', () => {
    c.write(Buffer.from([5, 0]))
    c.once('data', (req) => {
      const len = req[4]
      const host = req.subarray(5, 5 + len).toString()
      const port = req.readUInt16BE(5 + len)
      seen.push(`socks ${host}:${port}`)
      const up = net.connect(port, host === 'localhost' ? '127.0.0.1' : host, () => {
        c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
        c.pipe(up).pipe(c)
      })
      up.on('error', () => c.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0])))
    })
  })
})
const http = net.createServer((c) => {
  quiet(c)
  let head = ''
  const onData = (d: Buffer): void => {
    head += d.toString('latin1')
    const i = head.indexOf('\r\n\r\n')
    if (i < 0) return
    c.removeListener('data', onData)
    const m = /^CONNECT (\S+):(\d+) /.exec(head)!
    seen.push(`http ${m[1]}:${m[2]}`)
    if (m[1] === 'denied') {
      c.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')
      return
    }
    const up = quiet(
      net.connect(Number(m[2]), '127.0.0.1', () => {
        c.write('HTTP/1.1 200 Connection established\r\n\r\n')
        c.pipe(up).pipe(c)
      })
    )
  }
  c.on('data', onData)
})
let socksPort = 0
let httpPort = 0
let dir = ''
let srv: SftpTestServer

beforeAll(async () => {
  echoPort = await listen(echo)
  socksPort = await listen(socks)
  httpPort = await listen(http)
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-proxy-'))
  srv = await startSftpServer({
    root: path.join(dir, 'remote'),
    user: 'alice',
    password: 'pw',
    hostKey: utils.generateKeyPairSync('ecdsa', { bits: 256 }).private
  })
})
afterAll(async () => {
  echo.close()
  socks.close()
  http.close()
  await srv.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const roundTrip = (s: NodeJS.ReadWriteStream): Promise<string> =>
  new Promise((resolve) => {
    s.once('data', (d: Buffer) => resolve(d.toString()))
    s.write('ping-through-proxy')
  })

test('SOCKS5 and HTTP CONNECT carry bytes; the proxy sees the server name', async () => {
  const a = await socks5('127.0.0.1', socksPort, 'localhost', echoPort)
  expect(await roundTrip(a)).toBe('ping-through-proxy')
  a.destroy()
  const b = await httpConnect('127.0.0.1', httpPort, 'localhost', echoPort)
  expect(await roundTrip(b)).toBe('ping-through-proxy')
  b.destroy()
  expect(seen).toContain(`socks localhost:${echoPort}`)
  expect(seen).toContain(`http localhost:${echoPort}`)
  await expect(httpConnect('127.0.0.1', httpPort, 'denied', 1)).rejects.toThrow(/wants a login/)
})

test('a proxy command carries the connection; words and %h %p are expanded without a shell', async () => {
  expect(splitCommand('ncat --proxy "my proxy:8080" %h %p')).toEqual([
    'ncat',
    '--proxy',
    'my proxy:8080',
    '%h',
    '%p'
  ])
  expect(expandCommand(['x', '%h:%p', '100%%'], 'srv', 22)).toEqual(['x', 'srv:22', '100%'])
  const script = path.join(dir, 'pipe.cjs')
  fs.writeFileSync(
    script,
    "const s=require('net').connect(+process.argv[3],process.argv[2]);process.stdin.pipe(s).pipe(process.stdout)"
  )
  const d = commandStream(`"${process.execPath}" "${script}" %h %p`, '127.0.0.1', echoPort)
  expect(await roundTrip(d)).toBe('ping-through-proxy')
  d.destroy()
})

test('an SSH (SFTP) session logs in through a SOCKS5 proxy', async () => {
  const statuses: string[] = []
  const s = createSftpSession(
    {
      host: 'localhost',
      port: srv.port,
      username: 'alice',
      auth: 'password',
      keyPath: null,
      secret: 'pw',
      proxy: { type: 'socks5', host: '127.0.0.1', port: socksPort }
    },
    {
      knownHosts: new KnownHosts(path.join(dir, 'known_hosts')),
      prompts: { verifyHostKey: async () => true, askSecret: async () => null },
      readFile: (f) => fs.readFileSync(f)
    },
    (st) => statuses.push(st.state)
  )
  await expect.poll(() => statuses.at(-1), { timeout: 15000 }).toBe('ready')
  expect(seen).toContain(`socks localhost:${srv.port}`)
  s.close()
})
