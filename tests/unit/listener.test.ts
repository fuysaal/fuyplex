import net from 'node:net'
import { ListenerManager, upgradeCommands, type Connection } from '../../src/main/sessions/listener'

const once = <T>(fn: (resolve: (v: T) => void) => void): Promise<T> => new Promise(fn)

test('a connection becomes a session that replays its early output', async () => {
  const conns: Connection[] = []
  const mgr = new ListenerManager((c) => conns.push(c))
  await mgr.start(0 as number, '127.0.0.1').catch(() => {}) // port 0 is rejected
  // Use a real ephemeral port.
  const server = net.createServer()
  await once<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as net.AddressInfo).port
  server.close()
  await mgr.start(port, '127.0.0.1')

  const client = net.connect(port, '127.0.0.1')
  await once<void>((r) => client.on('connect', () => r()))
  client.write('id\n') // arrives before anyone attaches
  await once<void>((r) => setTimeout(r, 50))
  expect(conns).toHaveLength(1)
  expect(mgr.list().connections).toHaveLength(1)

  const session = mgr.take(conns[0].connId, 80, 24)!
  expect(session).not.toBeNull()
  const got: string[] = []
  session.onData((d) => got.push(d))
  // The buffered "id\n" replays, plus anything sent after attach.
  client.write('uid=0\n')
  await once<void>((r) => setTimeout(r, 50))
  expect(got.join('')).toContain('id')
  expect(got.join('')).toContain('uid=0')

  // write reaches the socket
  const echoed = once<string>((r) => client.on('data', (b) => r(b.toString())))
  session.write('whoami\n')
  // No server echo here; just ensure no throw. Close cleans up.
  session.close()
  mgr.closeAll()
  await Promise.race([echoed, once<string>((r) => setTimeout(() => r(''), 50))])
})

test('a port already in use is reported', async () => {
  const mgr = new ListenerManager(() => {})
  const server = net.createServer()
  await once<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as net.AddressInfo).port
  await expect(mgr.start(port, '127.0.0.1')).rejects.toThrow('PORT_IN_USE')
  server.close()
  mgr.closeAll()
})

test('upgrade commands set the pty and size', () => {
  const u = upgradeCommands(120, 40)
  expect(u.spawn).toContain('pty.spawn')
  expect(u.spawn).toContain('script -qc /bin/bash')
  expect(u.settle).toContain('stty rows 40 cols 120')
  expect(u.settle).toContain('TERM=xterm-256color')
  expect(upgradeCommands(0, -5).settle).toContain('rows 1 cols 1')
})

const freePort = async (): Promise<number> => {
  const s = net.createServer()
  await once<void>((r) => s.listen(0, '127.0.0.1', () => r()))
  const port = (s.address() as net.AddressInfo).port
  await once<void>((r) => s.close(() => r()))
  return port
}

test('list reports the address each port was opened on', async () => {
  const mgr = new ListenerManager(() => {})
  const port = await freePort()
  await mgr.start(port, '127.0.0.1')
  expect(mgr.list().ports).toEqual([{ port, bind: '127.0.0.1' }])
  await expect(mgr.start(port, '0.0.0.0')).rejects.toThrow('PORT_IN_USE')
  mgr.closeAll()
})

test('a loopback-only port opens shells without asking', async () => {
  const conns: Connection[] = []
  const mgr = new ListenerManager((c) => conns.push(c))
  const port = await freePort()
  await mgr.start(port, '127.0.0.1')
  const client = net.connect(port, '127.0.0.1')
  await once<void>((r) => client.on('connect', () => r()))
  await once<void>((r) => setTimeout(r, 50))
  expect(conns[0].approval).toBe(false)
  client.destroy()
  mgr.closeAll()
})

// The network case (0.0.0.0) asks the same way; loopback keeps the firewall out of the test.
test('a port that asks holds the shell, and a rejected shell is closed', async () => {
  const conns: Connection[] = []
  const mgr = new ListenerManager((c) => conns.push(c))
  const port = await freePort()
  await mgr.start(port, '127.0.0.1', true)
  const client = net.connect(port, '127.0.0.1')
  const closed = once<void>((r) => client.on('close', () => r()))
  await once<void>((r) => client.on('connect', () => r()))
  await once<void>((r) => setTimeout(r, 50))
  expect(conns[0].approval).toBe(true)
  expect(mgr.reject(conns[0].connId)).toBe(true)
  await closed
  expect(mgr.list().connections).toHaveLength(0)
  expect(mgr.take(conns[0].connId, 80, 24)).toBeNull()
  expect(mgr.reject('nope')).toBe(false)
  mgr.closeAll()
})

test('addresses lists IPv4 addresses a target can reach, without loopback', () => {
  const a = ListenerManager.addresses()
  expect(a.every((ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip) && !ip.startsWith('127.'))).toBe(true)
})
