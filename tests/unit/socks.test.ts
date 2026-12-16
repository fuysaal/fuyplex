import { parseSocksConnect } from '../../src/main/sessions/tunnels'

const req = (atyp: number, addr: number[], port: number): Buffer =>
  Buffer.from([5, 1, 0, atyp, ...addr, port >> 8, port & 255])

test('IPv4, domain and IPv6 CONNECT requests', () => {
  expect(parseSocksConnect(req(1, [10, 0, 0, 5], 22))).toEqual({
    host: '10.0.0.5',
    port: 22,
    size: 10
  })
  const name = [...Buffer.from('db.internal')]
  expect(parseSocksConnect(req(3, [name.length, ...name], 5432))).toEqual({
    host: 'db.internal',
    port: 5432,
    size: 5 + name.length + 2
  })
  const v6 = [0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]
  expect(parseSocksConnect(req(4, v6, 443))).toMatchObject({
    host: '2001:db8:0:0:0:0:0:1',
    port: 443
  })
})

test('partial requests wait; bad version, command or address type are refused', () => {
  expect(parseSocksConnect(Buffer.from([5, 1, 0, 1, 10]))).toBeNull()
  expect(parseSocksConnect(Buffer.from([5, 1, 0, 3, 20, 65]))).toBeNull()
  expect(parseSocksConnect(req(1, [1, 2, 3, 4], 80).subarray(0, 9))).toBeNull()
  expect(parseSocksConnect(Buffer.from([4, 1, 0, 1, 1, 2, 3, 4, 0, 80]))).toBe('bad')
  expect(parseSocksConnect(Buffer.from([5, 2, 0, 1, 1, 2, 3, 4, 0, 80]))).toBe('bad')
  expect(parseSocksConnect(Buffer.from([5, 1, 0, 9, 1, 2, 3, 4, 0, 80]))).toBe('bad')
})
