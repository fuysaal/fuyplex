/**
 * Optional master password. Saved passwords are always DPAPI-protected
 * (safeStorage); with a master password their text is first sealed with
 * AES-256-GCM under a key derived from it (scrypt), so another program running
 * as the same Windows user cannot read them. The key lives only in memory and is
 * wiped when Fuyplex locks.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import { readJsonSafe, writeJsonAtomic } from '../store/jsonFile'
import type { Cipher } from '../store/hosts'

/** Marks a secret sealed with the master key (inside the DPAPI layer). */
export const SEALED = 'fmp1:'
const CHECK = 'fuyplex-master-check'
/** scrypt cost: 2^16 × 8 × 128 B = 64 MB and about 0.2 s per try. */
const N = 2 ** 16
const MIN_PASSWORD = 8
const MAX_PASSWORD = 1024

export interface MasterFile {
  version: 1
  salt: string
  n: number
  /** CHECK sealed with the key: proves a password without storing it. */
  check: string
}

export function deriveKey(password: string, salt: Buffer, n = N): Buffer {
  return crypto.scryptSync(password.normalize('NFC'), salt, 32, {
    N: n,
    r: 8,
    p: 1,
    maxmem: 256 * n * 8
  })
}

export function seal(key: Buffer, text: string): string {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return SEALED + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}

export function unseal(key: Buffer, sealed: string): string {
  if (!sealed.startsWith(SEALED)) throw new Error('NOT_SEALED')
  const raw = Buffer.from(sealed.slice(SEALED.length), 'base64')
  const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), {
    authTagLength: 16
  })
  d.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')
}

export const isMasterPassword = (v: unknown): v is string =>
  typeof v === 'string' && v.length >= MIN_PASSWORD && v.length <= MAX_PASSWORD && !v.includes('\0')

const isMasterFile = (v: unknown): v is MasterFile => {
  const o = v as Record<string, unknown> | null
  return (
    typeof o === 'object' &&
    o !== null &&
    o.version === 1 &&
    typeof o.salt === 'string' &&
    typeof o.check === 'string' &&
    typeof o.n === 'number' &&
    Number.isInteger(Math.log2(o.n)) &&
    o.n >= 2 ** 14 &&
    o.n <= 2 ** 20
  )
}

/** The Cipher hosts use: DPAPI outside, the master key inside when one is set. */
export class Vault implements Cipher {
  private master: MasterFile | null
  private key: Buffer | null = null

  constructor(
    private readonly inner: Cipher,
    private readonly file: string
  ) {
    const f = readJsonSafe<unknown>(file, null)
    this.master = isMasterFile(f) ? f : null
  }

  /** A master password is set. */
  get enabled(): boolean {
    return this.master !== null
  }

  /** Secrets can be read and written now. */
  get open(): boolean {
    return this.master === null || this.key !== null
  }

  available(): boolean {
    return this.inner.available()
  }

  encrypt(s: string): Buffer {
    if (this.master === null) return this.inner.encrypt(s)
    if (!this.key) throw new Error('LOCKED')
    return this.inner.encrypt(seal(this.key, s))
  }

  decrypt(b: Buffer): string {
    const text = this.inner.decrypt(b)
    // Secrets saved before the master password was set stay readable.
    if (!text.startsWith(SEALED)) return text
    if (!this.key) throw new Error('LOCKED')
    return unseal(this.key, text)
  }

  /** The key for `password`, or null when it is wrong (or no master password is set). */
  private keyFor(password: string): Buffer | null {
    if (!this.master) return null
    const key = deriveKey(password, Buffer.from(this.master.salt, 'base64'), this.master.n)
    try {
      return unseal(key, this.master.check) === CHECK ? key : null
    } catch {
      key.fill(0)
      return null
    }
  }

  /** Opens the vault; false for a wrong password. */
  unlock(password: string): boolean {
    const key = this.keyFor(password)
    if (!key) return false
    this.key?.fill(0)
    this.key = key
    return true
  }

  /** Forgets the key (the vault stays set up). */
  lock(): void {
    this.key?.fill(0)
    this.key = null
  }

  /**
   * Sets a new master password (or replaces one: `current` must then be right).
   * `rewrite` re-saves every secret through this cipher after the switch.
   */
  setPassword(
    current: string | null,
    next: string,
    rewrite: (plain: Map<string, string>) => void,
    plain: () => Map<string, string>
  ): void {
    if (!isMasterPassword(next)) throw new Error('INVALID_ARGS')
    if (this.master && (current === null || !this.unlock(current)))
      throw new Error('WRONG_PASSWORD')
    // Read every secret with the old key before switching.
    const secrets = plain()
    const salt = crypto.randomBytes(16)
    const key = deriveKey(next, salt)
    const file: MasterFile = {
      version: 1,
      salt: salt.toString('base64'),
      n: N,
      check: seal(key, CHECK)
    }
    writeJsonAtomic(this.file, file)
    this.master = file
    this.key?.fill(0)
    this.key = key
    rewrite(secrets)
  }

  /** Removes the master password; secrets go back to DPAPI only. */
  removePassword(
    current: string,
    rewrite: (plain: Map<string, string>) => void,
    plain: () => Map<string, string>
  ): void {
    if (!this.master || !this.unlock(current)) throw new Error('WRONG_PASSWORD')
    const secrets = plain()
    this.master = null
    this.lock()
    rewrite(secrets)
    fs.rmSync(this.file, { force: true })
  }
}
