import { afterEach, expect, test } from 'vitest'
import { Client, Server, type CipherAlgorithm, type Connection } from 'ssh2'
import { generateKeyPairSync } from 'node:crypto'
import type { AddressInfo } from 'node:net'

const IGNORE = 2
/** Seen from OpenSSH 10 after a large paste at a prompt that does not echo. */
const SIZE = 44553

interface Internals {
  _protocol: {
    _packetRW: {
      write: {
        allocStart: number
        alloc(n: number): Buffer
        finalize(p: Buffer): Buffer
      }
    }
    _cipher: { encrypt(p: Buffer): void }
  }
}

let server: Server | null = null
let client: Client | null = null

afterEach(async () => {
  client?.end()
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()))
  server = client = null
})

function sendIgnore(conn: Connection, size: number): void {
  const proto = (conn as unknown as Internals)._protocol
  const p = proto._packetRW.write.allocStart
  const packet = proto._packetRW.write.alloc(1 + 4 + size)
  packet[p] = IGNORE
  packet.writeUInt32BE(size, p + 1)
  proto._cipher.encrypt(proto._packetRW.write.finalize(packet))
}

const ciphers: CipherAlgorithm[] = [
  'aes128-gcm@openssh.com',
  'chacha20-poly1305@openssh.com',
  'aes256-ctr'
]

test.each(ciphers)('a packet above 35000 bytes keeps the connection open (%s)', async (cipher) => {
  const key = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' }
  }).privateKey
  server = new Server({ hostKeys: [key] }, (conn) => {
    conn.on('error', () => {})
    conn.on('authentication', (ctx) => ctx.accept())
    conn.on('session', (accept) => {
      accept().on('exec', (ok) => {
        const channel = ok()
        sendIgnore(conn, SIZE)
        channel.write('still here')
        channel.exit(0)
        channel.end()
      })
    })
  })
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as AddressInfo).port
  client = new Client()
  const text = await new Promise<string>((resolve, reject) => {
    client!.on('error', reject)
    client!.on('ready', () =>
      client!.exec('x', (err, channel) => {
        if (err) return reject(err)
        let out = ''
        channel.on('data', (d: Buffer) => (out += d.toString()))
        channel.on('close', () => resolve(out))
      })
    )
    client!.connect({
      host: '127.0.0.1',
      port,
      username: 'x',
      password: 'x',
      algorithms: { cipher: [cipher] }
    })
  })
  expect(text).toBe('still here')
})
