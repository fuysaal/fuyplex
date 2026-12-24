import crypto from 'node:crypto'

/**
 * Saved passwords travel in a backup only when the user sets a passphrase:
 * DPAPI blobs open on this Windows account alone. scrypt (N=2^17, r=8, p=1,
 * the OWASP minimum) derives the key; AES-256-GCM seals and authenticates.
 */
export interface Sealed {
  kdf: 'scrypt'
  N: number
  r: number
  p: number
  salt: string
  iv: string
  tag: string
  data: string
}

export const MIN_PASSPHRASE = 8
const N = 1 << 17
const R = 8
const P = 1
/** scrypt needs 128 * N * r bytes; allow that plus headroom. */
const maxmem = (n: number, r: number): number => 128 * n * r + 32 * 1024 * 1024

function key(pass: string, salt: Buffer, n: number, r: number, p: number): Buffer {
  return crypto.scryptSync(pass.normalize('NFC'), salt, 32, { N: n, r, p, maxmem: maxmem(n, r) })
}

export function seal(secrets: Record<string, string>, pass: string): Sealed {
  if (pass.length < MIN_PASSPHRASE) throw new Error('WEAK_PASSPHRASE')
  const salt = crypto.randomBytes(16)
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key(pass, salt, N, R, P), iv)
  const data = Buffer.concat([c.update(JSON.stringify(secrets), 'utf8'), c.final()])
  return {
    kdf: 'scrypt',
    N,
    r: R,
    p: P,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: c.getAuthTag().toString('base64'),
    data: data.toString('base64')
  }
}

export function isSealed(v: unknown): v is Sealed {
  if (typeof v !== 'object' || v === null) return false
  const s = v as Record<string, unknown>
  const pow2 = (n: unknown): boolean =>
    typeof n === 'number' &&
    Number.isInteger(n) &&
    n >= 1 << 14 &&
    n <= 1 << 20 &&
    (n & (n - 1)) === 0
  return (
    s.kdf === 'scrypt' &&
    pow2(s.N) &&
    typeof s.r === 'number' &&
    s.r >= 1 &&
    s.r <= 16 &&
    typeof s.p === 'number' &&
    s.p >= 1 &&
    s.p <= 4 &&
    ['salt', 'iv', 'tag', 'data'].every((k) => typeof s[k] === 'string')
  )
}

/** Secrets by host reference; throws BAD_PASSPHRASE when the passphrase is wrong. */
export function unseal(s: Sealed, pass: string): Record<string, string> {
  try {
    const d = crypto.createDecipheriv(
      'aes-256-gcm',
      key(pass, Buffer.from(s.salt, 'base64'), s.N, s.r, s.p),
      Buffer.from(s.iv, 'base64'),
      { authTagLength: 16 }
    )
    d.setAuthTag(Buffer.from(s.tag, 'base64'))
    const text = Buffer.concat([d.update(Buffer.from(s.data, 'base64')), d.final()]).toString(
      'utf8'
    )
    const v = JSON.parse(text) as unknown
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('shape')
    const out: Record<string, string> = {}
    for (const [k, x] of Object.entries(v)) if (typeof x === 'string') out[k] = x
    return out
  } catch {
    throw new Error('BAD_PASSPHRASE')
  }
}
