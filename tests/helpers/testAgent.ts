// A minimal SSH agent (OpenSSH protocol: list keys, sign) on a pipe or socket, for tests
// of agent use and forwarding without touching the user's own agent.
import net from 'node:net'
import { utils, type ParsedKey } from 'ssh2'

const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
const str = (b: Buffer | string): Buffer => {
  const v = typeof b === 'string' ? Buffer.from(b) : b
  return Buffer.concat([u32(v.length), v])
}

export interface TestAgent {
  /** Requests seen: 'list' and 'sign'. */
  seen: string[]
  close(): Promise<void>
}

export async function startTestAgent(where: string, privateKeys: string[]): Promise<TestAgent> {
  const keys = privateKeys.map((k) => {
    const p = utils.parseKey(k)
    if (p instanceof Error) throw p
    return (Array.isArray(p) ? p[0] : p) as ParsedKey
  })
  const seen: string[] = []
  const reply = (sock: net.Socket, body: Buffer): void => {
    sock.write(Buffer.concat([u32(body.length), body]))
  }
  const server = net.createServer((sock) => {
    sock.on('error', () => {})
    let buf = Buffer.alloc(0)
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) {
        const msg = buf.subarray(4, 4 + buf.readUInt32BE(0))
        buf = buf.subarray(4 + msg.length)
        const type = msg[0]
        if (type === 11) {
          seen.push('list')
          const ids = keys.map((k) => Buffer.concat([str(k.getPublicSSH()), str('fuyplex-test')]))
          reply(sock, Buffer.concat([Buffer.from([12]), u32(keys.length), ...ids]))
        } else if (type === 13) {
          seen.push('sign')
          const blobLen = msg.readUInt32BE(1)
          const blob = msg.subarray(5, 5 + blobLen)
          const dataLen = msg.readUInt32BE(5 + blobLen)
          const data = msg.subarray(9 + blobLen, 9 + blobLen + dataLen)
          const key = keys.find((k) => k.getPublicSSH().equals(blob))
          const sig = key?.sign(data)
          if (!key || !sig || sig instanceof Error) reply(sock, Buffer.from([5]))
          else
            reply(
              sock,
              Buffer.concat([Buffer.from([14]), str(Buffer.concat([str(key.type), str(sig)]))])
            )
        } else reply(sock, Buffer.from([5]))
      }
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(where, () => resolve())
  })
  return { seen, close: () => new Promise((r) => server.close(() => r())) }
}
