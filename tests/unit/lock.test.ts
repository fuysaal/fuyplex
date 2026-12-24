import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { SEALED, Vault, deriveKey, seal, unseal } from '../../src/main/lock/vault'
import { LockManager } from '../../src/main/lock/lock'
import { helloOutcome } from '../../src/main/lock/hello'
import { HostStore, type Cipher } from '../../src/main/store/hosts'

// Stands in for DPAPI: reversible, and marks what it wrapped.
const fakeDpapi: Cipher = {
  available: () => true,
  encrypt: (s) => Buffer.from('dpapi:' + s),
  decrypt: (b) => {
    const t = b.toString()
    if (!t.startsWith('dpapi:')) throw new Error('bad')
    return t.slice(6)
  }
}

let dir = ''
const tmp = (): string => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuy-lock-')))
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('master password vault', () => {
  test('seal / unseal round trip; a wrong key fails', () => {
    const k = deriveKey('correct horse', Buffer.alloc(16, 1), 2 ** 14)
    const s = seal(k, 'pässwörd')
    expect(s.startsWith(SEALED)).toBe(true)
    expect(unseal(k, s)).toBe('pässwörd')
    expect(() => unseal(deriveKey('wrong', Buffer.alloc(16, 1), 2 ** 14), s)).toThrow()
    // Cut inside the tag of an empty text: Node would accept 4 bytes of a tag.
    const empty = seal(k, '')
    const at = empty.length - Buffer.alloc(28).toString('base64').length
    const raw = Buffer.from(empty.slice(at), 'base64')
    expect(unseal(k, empty)).toBe('')
    expect(() => unseal(k, empty.slice(0, at) + raw.subarray(0, 16).toString('base64'))).toThrow()
  })

  test('set, lock, unlock and remove; secrets are sealed inside DPAPI and survive each step', () => {
    const d = tmp()
    const vault = new Vault(fakeDpapi, path.join(d, 'master.json'))
    const hosts = new HostStore(path.join(d, 'hosts.json'), vault)
    const h = hosts.save({
      name: 'a',
      host: 'h',
      port: 22,
      username: 'u',
      auth: 'password',
      keyPath: null,
      secret: 'pw-1'
    } as never)
    const raw = (): string =>
      Buffer.from(
        JSON.parse(fs.readFileSync(path.join(d, 'hosts.json'), 'utf8')).hosts[0].secret,
        'base64'
      ).toString()
    expect(raw()).toBe('dpapi:pw-1')

    vault.setPassword(
      null,
      'master-pass-1',
      (p) => hosts.rewriteSecrets(p),
      () => hosts.allSecrets()
    )
    expect(raw().startsWith('dpapi:' + SEALED)).toBe(true)
    expect(raw()).not.toContain('pw-1')
    expect(hosts.getSecret(h.id)).toBe('pw-1')

    vault.lock()
    expect(vault.open).toBe(false)
    expect(hosts.getSecret(h.id)).toBeNull()
    expect(vault.unlock('nope-nope')).toBe(false)
    expect(vault.unlock('master-pass-1')).toBe(true)
    expect(hosts.getSecret(h.id)).toBe('pw-1')

    // A fresh start reads the master file; the key is not on disk.
    const again = new Vault(fakeDpapi, path.join(d, 'master.json'))
    expect(again.enabled).toBe(true)
    expect(again.open).toBe(false)
    expect(fs.readFileSync(path.join(d, 'master.json'), 'utf8')).not.toContain('master-pass-1')

    expect(() =>
      vault.setPassword(
        'wrong-wrong',
        'x'.repeat(9),
        (p) => hosts.rewriteSecrets(p),
        () => hosts.allSecrets()
      )
    ).toThrow('WRONG_PASSWORD')
    vault.removePassword(
      'master-pass-1',
      (p) => hosts.rewriteSecrets(p),
      () => hosts.allSecrets()
    )
    expect(raw()).toBe('dpapi:pw-1')
    expect(fs.existsSync(path.join(d, 'master.json'))).toBe(false)
  })

  test('too short a master password is refused', () => {
    const vault = new Vault(fakeDpapi, path.join(tmp(), 'master.json'))
    expect(() =>
      vault.setPassword(
        null,
        'short',
        () => {},
        () => new Map()
      )
    ).toThrow('INVALID_ARGS')
  })
})

describe('lock manager', () => {
  const make = (o: {
    lockEnabled?: boolean
    idle?: number
    master?: boolean
    hello?: 'verified' | 'canceled'
  }): {
    lock: LockManager
    vault: Vault
    changed: ReturnType<typeof vi.fn>
    hello: ReturnType<typeof vi.fn>
    set: { lockEnabled: boolean }
    advance(ms: number): number
  } => {
    const vault = new Vault(fakeDpapi, path.join(tmp(), 'master.json'))
    if (o.master)
      vault.setPassword(
        null,
        'master-pass-1',
        () => {},
        () => new Map()
      )
    const changed = vi.fn()
    const hello = vi.fn(async () => true)
    const set = { lockEnabled: o.lockEnabled ?? false }
    let t = 0
    const lock = new LockManager({
      vault,
      settings: () => ({ lockEnabled: set.lockEnabled, lockIdleMinutes: o.idle ?? 10 }),
      helloAvailable: hello as () => Promise<boolean>,
      helloVerify: async () => o.hello ?? 'verified',
      changed,
      now: () => t
    })
    return { lock, vault, changed, hello, set, advance: (ms: number) => (t += ms) }
  }

  test('no lock configured: never locks', () => {
    const { lock } = make({})
    expect(lock.isLocked()).toBe(false)
    expect(lock.lock()).toBe(false)
    lock.idle(99999)
    expect(lock.isLocked()).toBe(false)
  })

  test('Windows Hello is only looked up when the lock needs it, and once', async () => {
    // Lock off, or a master password: no PowerShell is started for nothing.
    const off = make({})
    off.lock.settingsChanged()
    off.lock.lock()
    expect(off.hello).not.toHaveBeenCalled()
    expect(off.lock.state().helloKnown).toBe(false)
    expect(make({ master: true, lockEnabled: true }).hello).not.toHaveBeenCalled()
    // Settings > Security asks.
    expect(await off.lock.checkHello()).toMatchObject({ helloKnown: true, helloAvailable: true })
    await off.lock.checkHello()
    expect(off.hello).toHaveBeenCalledTimes(1)
    expect(off.changed).toHaveBeenLastCalledWith(expect.objectContaining({ helloKnown: true }))
    // Switched on later, or on from the start.
    const later = make({})
    later.set.lockEnabled = true
    later.lock.settingsChanged()
    expect(later.hello).toHaveBeenCalledTimes(1)
    expect(make({ lockEnabled: true }).hello).toHaveBeenCalledTimes(1)
  })

  test('starts locked; Windows Hello opens it; cancel keeps it locked', async () => {
    const ok = make({ lockEnabled: true })
    expect(ok.lock.isLocked()).toBe(true)
    expect(await ok.lock.unlockHello()).toBe('verified')
    expect(ok.lock.isLocked()).toBe(false)
    const no = make({ lockEnabled: true, hello: 'canceled' })
    expect(await no.lock.unlockHello()).toBe('canceled')
    expect(no.lock.isLocked()).toBe(true)
  })

  test('idle time locks after the chosen minutes; 0 never', () => {
    const a = make({ lockEnabled: true, idle: 5 })
    a.lock.unlockHello()
    return Promise.resolve().then(async () => {
      await a.lock.unlockHello()
      a.lock.idle(4 * 60)
      expect(a.lock.isLocked()).toBe(false)
      a.lock.idle(5 * 60)
      expect(a.lock.isLocked()).toBe(true)
      const b = make({ lockEnabled: true, idle: 0 })
      await b.lock.unlockHello()
      b.lock.idle(10 ** 6)
      expect(b.lock.isLocked()).toBe(false)
    })
  })

  test('with a master password only the password opens it, and locking wipes the key', async () => {
    const { lock, vault, advance } = make({ master: true })
    expect(lock.isLocked()).toBe(true)
    expect(lock.state().method).toBe('password')
    expect(await lock.unlockHello()).toBe('needs-password')
    expect(lock.unlockPassword('master-pass-1')).toBe(true)
    expect(vault.open).toBe(true)
    lock.lock()
    expect(vault.open).toBe(false)
    // Wrong passwords: after three, tries are refused for a while, even the right one.
    for (let i = 0; i < 4; i++) expect(lock.unlockPassword('wrong-pass')).toBe(false)
    expect(lock.unlockPassword('master-pass-1')).toBe(false)
    advance(3000)
    expect(lock.unlockPassword('master-pass-1')).toBe(true)
  })

  test('Hello results map to what the lock needs', () => {
    expect(helloOutcome('Verified')).toBe('verified')
    expect(helloOutcome('Canceled')).toBe('canceled')
    expect(helloOutcome('NotConfiguredForUser')).toBe('unavailable')
    expect(helloOutcome('')).toBe('failed')
  })
})

test.runIf(process.platform === 'win32')(
  'Windows Hello availability is read from WinRT (no prompt)',
  async () => {
    const { helloAvailable } = await import('../../src/main/lock/hello')
    expect(typeof (await helloAvailable())).toBe('boolean')
  },
  30_000
)

test('no Windows Hello and no master password: the lock never shuts the app', async () => {
  const vault = new Vault(fakeDpapi, path.join(tmp(), 'master.json'))
  const lock = new LockManager({
    vault,
    settings: () => ({ lockEnabled: true, lockIdleMinutes: 1 }),
    helloAvailable: async () => false,
    helloVerify: async () => 'unavailable',
    changed: () => {}
  })
  await new Promise((r) => setTimeout(r, 0))
  expect(lock.isLocked()).toBe(false)
  expect(lock.lock()).toBe(false)
})
