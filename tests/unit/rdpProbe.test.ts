import net from 'node:net'
import { afterEach, expect, test } from 'vitest'
import {
  auditRdp,
  connectionRequest,
  negotiate,
  parseConfirm
} from '../../src/main/sessions/rdpProbe'

/** Fake RDP server: answers each X.224 request with a NEG_RSP / NEG_FAILURE per policy. */
function server(policy: (requested: number) => Buffer): Promise<{ port: number; close(): void }> {
  const s = net.createServer((c) =>
    c.once('data', (d) => {
      const requested = d.readUInt32LE(15)
      c.end(policy(requested))
    })
  )
  return new Promise((r) =>
    s.listen(0, '127.0.0.1', () =>
      r({ port: (s.address() as net.AddressInfo).port, close: () => s.close() })
    )
  )
}
const confirm = (type: number, value: number): Buffer => {
  const b = Buffer.from('030000130ed000001234000200080000000000', 'hex')
  b[11] = type
  b.writeUInt32LE(value, 15)
  return b
}
let srv: { close(): void } | null = null
afterEach(() => srv?.close())

test('builds a valid X.224 connection request', () => {
  expect(connectionRequest(0x0b).toString('hex')).toBe('030000130ee00000000000010008000b000000')
})

test('parses negotiation replies', () => {
  expect(parseConfirm(confirm(2, 2))).toEqual({ kind: 'selected', protocol: 2 })
  expect(parseConfirm(confirm(3, 5))).toEqual({ kind: 'failure', code: 5 })
  expect(parseConfirm(Buffer.from('03000b06d00000123400', 'hex'))).toBeNull()
  expect(parseConfirm(Buffer.from('0300000b06d00000123400', 'hex'))).toEqual({ kind: 'legacy' })
})

test('NLA enforced, no Standard RDP: strong', async () => {
  const s = await server((req) => (req & 2 ? confirm(2, 2) : confirm(3, 5)))
  srv = s
  const a = await auditRdp('127.0.0.1', s.port)
  expect(a).toMatchObject({
    nlaRequired: true,
    standardRdpAllowed: false,
    best: 'CredSSP (NLA)',
    verdict: 'strong'
  })
})

test('NLA off and Standard RDP accepted: weak with reasons', async () => {
  const s = await server((req) => (req & 1 ? confirm(2, 1) : confirm(2, 0)))
  srv = s
  const a = await auditRdp('127.0.0.1', s.port)
  expect(a.verdict).toBe('weak')
  expect(a.nlaRequired).toBe(false)
  expect(a.standardRdpAllowed).toBe(true)
  expect(a.notes.join(' ')).toMatch(/Network Level Authentication/)
})

test('a silent port times out instead of hanging', async () => {
  const s = net.createServer(() => {})
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  srv = { close: () => s.close() }
  await expect(
    negotiate('127.0.0.1', (s.address() as net.AddressInfo).port, 3, 300)
  ).rejects.toThrow('RDP_PROBE_TIMEOUT')
})
