import { loopbackRefuses } from '../helpers/loopback'
import net from 'node:net'
import { afterEach, expect, test } from 'vitest'
import { TelnetParser, createTelnetSession, encodeInput } from '../../src/main/sessions/telnet'
import { x11Port } from '../../src/main/sessions/ssh'

const IAC = 255
let server: net.Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

test('negotiation: echo/SGA accepted, window size and terminal type sent, others refused', () => {
  const sent: number[][] = []
  const p = new TelnetParser((b) => sent.push([...b]), { cols: 80, rows: 24 })
  const data = p.feed(
    Buffer.from([
      IAC,
      251,
      1, // WILL ECHO
      IAC,
      253,
      31, // DO NAWS
      IAC,
      253,
      24, // DO TTYPE
      IAC,
      250,
      24,
      1,
      IAC,
      240, // SB TTYPE SEND
      IAC,
      253,
      39, // DO NEW-ENVIRON (refused)
      104,
      105,
      IAC,
      IAC // "hi" + literal 255
    ])
  )
  expect([...data]).toEqual([104, 105, 255])
  expect(sent).toEqual([
    [IAC, 253, 1],
    [IAC, 251, 31],
    [IAC, 250, 31, 0, 80, 0, 24, IAC, 240],
    [IAC, 251, 24],
    [IAC, 250, 24, 0, ...Buffer.from('XTERM-256COLOR'), IAC, 240],
    [IAC, 252, 39]
  ])
  p.resize(255, 50)
  // 255 inside the size is doubled.
  expect(sent.at(-1)).toEqual([IAC, 250, 31, 0, IAC, IAC, 0, 50, IAC, 240])
  // A negotiation split across chunks still works.
  sent.length = 0
  expect([...p.feed(Buffer.from([IAC]))]).toEqual([])
  expect([...p.feed(Buffer.from([251, 3, 65]))]).toEqual([65])
  expect(sent).toEqual([[IAC, 253, 3]])
})

test('typed input: IAC doubled, bare CR becomes CR NUL', () => {
  expect([...encodeInput('ls\r')]).toEqual([108, 115, 13, 0])
  expect([...encodeInput('a\r\n')]).toEqual([97, 13, 10])
  expect([...encodeInput('\xff')]).toEqual([0xc3, 0xbf])
})

test('a telnet session talks to a server and reports the end', async () => {
  const got: Buffer[] = []
  server = net.createServer((sock) => {
    sock.write(Buffer.concat([Buffer.from([IAC, 253, 31]), Buffer.from('login: ')]))
    sock.on('data', (b) => {
      got.push(b)
      if (b.includes(13)) sock.end('bye\r\n')
    })
  })
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
  const port = (server.address() as net.AddressInfo).port
  const s = createTelnetSession({ host: '127.0.0.1', port, cols: 100, rows: 30 })
  let out = ''
  s.onData((d) => (out += d))
  const exited = new Promise<number | null>((r) => s.onExit(r))
  await expect.poll(() => out).toContain('login: ')
  s.write('root\r')
  expect(await exited).toBe(0)
  expect(out).toContain('bye')
  const all = Buffer.concat(got)
  expect(all.includes(Buffer.from([IAC, 250, 31, 0, 100, 0, 30, IAC, 240]))).toBe(true)
  expect(all.includes(Buffer.from('root\r\0'))).toBe(true)
})

test('a refused telnet connection ends with a readable reason', async (ctx) => {
  if (!(await loopbackRefuses())) ctx.skip()
  const s = createTelnetSession({ host: '127.0.0.1', port: 1, cols: 80, rows: 24 })
  let out = ''
  s.onData((d) => (out += d))
  expect(await new Promise((r) => s.onExit(r))).toBeNull()
  expect(out).toContain('connection refused')
})

test('X11 displays map to TCP ports', () => {
  expect(x11Port('localhost:0')).toBe(6000)
  expect(x11Port(':1.0')).toBe(6001)
  expect(x11Port('127.0.0.1:10')).toBe(6010)
  expect(x11Port('evil.com:0')).toBeNull()
})

test.runIf(process.platform === 'win32')(
  'a missing COM port ends with a readable reason',
  async () => {
    const { createSerialSession, listSerialPorts } = await import('../../src/main/sessions/serial')
    expect(Array.isArray(await listSerialPorts())).toBe(true)
    const s = createSerialSession('COM199', {
      baudRate: 9600,
      dataBits: 8,
      parity: 'none',
      stopBits: 1
    })
    let out = ''
    s.onData((d) => (out += d))
    expect(await new Promise((r) => s.onExit(r))).toBeNull()
    expect(out).toContain('could not open COM199')
  }
)
