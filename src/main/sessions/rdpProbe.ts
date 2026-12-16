import net from 'node:net'

/**
 * RDP security check without logging in: sends X.224 Connection Requests (MS-RDPBCGR
 * 2.2.1.1) asking for specific security protocols and reads what the server picks.
 * Nothing but the negotiation packet is sent; no credentials are involved.
 */

import {
  PROTOCOL_HYBRID,
  PROTOCOL_HYBRID_EX,
  PROTOCOL_RDP,
  PROTOCOL_SSL,
  judge,
  type NegResult,
  type RdpAudit
} from '../../shared/rdpAudit'

export { judge }

/** TPKT + X.224 CR + RDP_NEG_REQ asking for `protocols`. */
export function connectionRequest(protocols: number): Buffer {
  const neg = Buffer.from([0x01, 0x00, 0x08, 0x00, protocols & 0xff, 0, 0, 0])
  const x224 = Buffer.concat([Buffer.from([6 + neg.length, 0xe0, 0, 0, 0, 0, 0]), neg])
  const tpkt = Buffer.from([0x03, 0x00, 0, 4 + x224.length])
  return Buffer.concat([tpkt, x224])
}

/** Parses the server's X.224 Connection Confirm. */
export function parseConfirm(b: Buffer): NegResult | null {
  if (b.length < 11 || b[0] !== 0x03 || b[5] !== 0xd0) return null
  // No RDP_NEG_RSP: a pre-2003 style server that only speaks Standard RDP Security.
  if (b.length < 19) return { kind: 'legacy' }
  const type = b[11]
  const value = b.readUInt32LE(15)
  if (type === 0x02) return { kind: 'selected', protocol: value }
  if (type === 0x03) return { kind: 'failure', code: value }
  return null
}

export function negotiate(
  host: string,
  port: number,
  protocols: number,
  timeoutMs = 5000
): Promise<NegResult> {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host, port })
    let buf = Buffer.alloc(0)
    const done = (err: Error | null, r?: NegResult): void => {
      s.destroy()
      if (err) reject(err)
      else resolve(r!)
    }
    s.setTimeout(timeoutMs, () => done(new Error('RDP_PROBE_TIMEOUT')))
    s.on('error', (e) => done(e))
    s.on('connect', () => s.write(connectionRequest(protocols)))
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      if (buf.length >= 4 && buf.length >= buf.readUInt16BE(2)) {
        const r = parseConfirm(buf.subarray(0, buf.readUInt16BE(2)))
        done(r ? null : new Error('RDP_PROBE_BAD_REPLY'), r ?? undefined)
      }
    })
    s.on('end', () => done(new Error('RDP_PROBE_CLOSED')))
  })
}

export async function auditRdp(host: string, port: number): Promise<RdpAudit> {
  const all = await negotiate(host, port, PROTOCOL_SSL | PROTOCOL_HYBRID | PROTOCOL_HYBRID_EX)
  const tlsOnly = await negotiate(host, port, PROTOCOL_SSL)
  const rdpOnly = await negotiate(host, port, PROTOCOL_RDP)
  return judge(all, tlsOnly, rdpOnly)
}
