export const PROTOCOL_RDP = 0x0
export const PROTOCOL_SSL = 0x1
export const PROTOCOL_HYBRID = 0x2
export const PROTOCOL_HYBRID_EX = 0x8

export type NegResult =
  { kind: 'selected'; protocol: number } | { kind: 'failure'; code: number } | { kind: 'legacy' }

/** Result of the RDP security check (see src/main/sessions/rdpProbe.ts). */
export interface RdpAudit {
  /** Server requires Network Level Authentication (CredSSP) before a session. */
  nlaRequired: boolean
  /** Server still accepts the old Standard RDP Security (no TLS). */
  standardRdpAllowed: boolean
  /** Best protocol the server chose when offered everything. */
  best: 'CredSSP (NLA)' | 'CredSSP early auth' | 'TLS' | 'Standard RDP' | 'unknown'
  verdict: 'strong' | 'weak' | 'unknown'
  notes: string[]
}

const NAME: Record<number, RdpAudit['best']> = {
  [PROTOCOL_HYBRID]: 'CredSSP (NLA)',
  [PROTOCOL_HYBRID_EX]: 'CredSSP early auth',
  [PROTOCOL_SSL]: 'TLS',
  [PROTOCOL_RDP]: 'Standard RDP'
}

/** Combines the replies: everything offered, TLS only, and Standard RDP only. */
export function judge(all: NegResult, tlsOnly: NegResult, rdpOnly: NegResult): RdpAudit {
  const notes: string[] = []
  const best =
    all.kind === 'selected'
      ? (NAME[all.protocol] ?? 'unknown')
      : all.kind === 'legacy'
        ? 'Standard RDP'
        : 'unknown'
  // HYBRID_REQUIRED_BY_SERVER (0x05) when only TLS is offered means NLA is enforced.
  const nlaRequired = tlsOnly.kind === 'failure' && tlsOnly.code === 0x05
  const standardRdpAllowed = rdpOnly.kind === 'selected' || rdpOnly.kind === 'legacy'
  if (!nlaRequired)
    notes.push(
      'Network Level Authentication is not required: anyone can reach the Windows sign-in screen before authenticating (BlueKeep-style pre-auth attack surface).'
    )
  if (standardRdpAllowed)
    notes.push(
      'Standard RDP Security (no TLS, RC4) is still accepted; it can be downgraded and intercepted.'
    )
  if (best === 'TLS') notes.push('The server prefers TLS without CredSSP.')
  const verdict =
    best === 'unknown' ? 'unknown' : nlaRequired && !standardRdpAllowed ? 'strong' : 'weak'
  return { nlaRequired, standardRdpAllowed, best, verdict, notes }
}
