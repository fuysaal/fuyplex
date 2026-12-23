import { isVaultRef } from '../../shared/vault'
import crypto from 'node:crypto'
import { readJsonSafe, writeJsonAtomic } from './jsonFile'
import { isAbsoluteLocalPath } from '../../shared/keyPath'
import { policy } from '../policy'
import { isCanonicalChord } from '../../shared/actions'
import {
  isComPort,
  isElevation,
  isHostTag,
  isProxySpec,
  isSerialSettings
} from '../../shared/types'
import {
  MAX_FORWARDS,
  MAX_GROUP_NAME,
  type Forward,
  PROTOCOLS,
  PROTOCOL_AUTH,
  type AuthKind,
  type Host,
  type HostInput,
  type Protocol
} from '../../shared/types'

export interface Cipher {
  available(): boolean
  encrypt(s: string): Buffer
  decrypt(b: Buffer): string
}

export function createSafeStorageCipher(): Cipher {
  // Imported lazily so unit tests never need Electron.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { safeStorage } = require('electron') as typeof import('electron')
  return {
    // Linux without a keyring (GNOME Keyring / KWallet) falls back to "basic_text": a
    // fixed key, not real protection. Passwords are then not saved at all.
    available: () =>
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b)
  }
}

interface StoredHost extends Omit<Host, 'hasSecret' | 'hasRootSecret'> {
  secret?: string
  /** Password for `elevate`, encrypted like `secret`. */
  rootSecret?: string
}

/** Key of a host's root password in allSecrets / rewriteSecrets (ids are UUIDs, no '#'). */
export const rootSecretKey = (id: string): string => `${id}#root`

/** Becoming root is done by the built-in client only. */
const canElevate = (h: { protocol: unknown; systemSsh: unknown; auth: unknown }): boolean =>
  h.protocol === 'ssh' && h.systemSsh !== true && h.auth !== 'kerberos'

const AUTH_KINDS: readonly AuthKind[] = ['password', 'key', 'agent', 'interactive', 'kerberos']

/** Trimmed group name, or null when empty / invalid. */
function cleanGroup(g: unknown): string | null {
  if (typeof g !== 'string') return null
  const t = g.trim()
  return t === '' || t.length > MAX_GROUP_NAME ? null : t
}

const sameGroup = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

const isPort = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 65535

/** Forward rule check; D rules carry no target. */
export function isForward(f: unknown): f is Forward {
  if (typeof f !== 'object' || f === null) return false
  const r = f as Record<string, unknown>
  if (!isPort(r.bindPort)) return false
  if (r.type === 'D') return true
  return (
    (r.type === 'L' || r.type === 'R') &&
    typeof r.host === 'string' &&
    r.host !== '' &&
    r.host.length <= 255 &&
    !/\s/.test(r.host) &&
    isPort(r.port)
  )
}

const cleanForward = (f: Forward): Forward =>
  f.type === 'D'
    ? { type: 'D', bindPort: f.bindPort, host: '', port: 0 }
    : { type: f.type, bindPort: f.bindPort, host: f.host, port: f.port }

const isStored = (e: unknown): e is StoredHost => {
  if (typeof e !== 'object' || e === null) return false
  const h = e as Record<string, unknown>
  // Files written before protocols existed hold ssh hosts only.
  if (h.protocol === undefined) h.protocol = 'ssh'
  // ... and before tunnels: no jump host, no forwards. Bad entries are dropped.
  if (typeof h.jumpHostId !== 'string') h.jumpHostId = null
  h.forwards = Array.isArray(h.forwards) ? h.forwards.filter(isForward).map(cleanForward) : []
  // ... and before host shortcuts.
  if (typeof h.hotkey !== 'string' || !isCanonicalChord(h.hotkey)) h.hotkey = null
  // ... and before X11 and serial lines.
  h.x11 = h.x11 === true && h.protocol === 'ssh'
  // ... and before agent forwarding and Windows OpenSSH.
  h.agentForward = h.agentForward === true && h.protocol === 'ssh'
  h.systemSsh = h.systemSsh === true && h.protocol === 'ssh'
  // ... and before environment tags.
  if (!isHostTag(h.tag)) h.tag = null
  // ... and before password managers.
  if (
    (h.protocol !== 'ssh' && h.protocol !== 'rdp') ||
    (h.auth !== 'password' && h.auth !== 'key') ||
    !isVaultRef(h.vault)
  )
    h.vault = null
  // ... and before becoming root after the login.
  if (
    !isElevation(h.elevate) ||
    !canElevate(h as { protocol: unknown; systemSsh: unknown; auth: unknown })
  )
    h.elevate = null
  if (h.elevate === null || typeof h.rootSecret !== 'string') delete h.rootSecret
  // ... and before proxies.
  if (h.protocol !== 'ssh' || !isProxySpec(h.proxy)) h.proxy = null
  if (h.protocol !== 'serial' || !isSerialSettings(h.serial)) h.serial = null
  if (h.protocol === 'serial' && h.serial === null) return false
  return (
    PROTOCOLS.includes(h.protocol as Protocol) &&
    typeof h.id === 'string' &&
    h.id !== '' &&
    typeof h.name === 'string' &&
    typeof h.host === 'string' &&
    typeof h.port === 'number' &&
    Number.isInteger(h.port) &&
    h.port >= (h.protocol === 'serial' ? 0 : 1) &&
    h.port <= 65535 &&
    typeof h.username === 'string' &&
    (h.group === null || typeof h.group === 'string') &&
    AUTH_KINDS.includes(h.auth as AuthKind) &&
    (h.keyPath === null || typeof h.keyPath === 'string') &&
    (h.secret === undefined || typeof h.secret === 'string')
  )
}

const pick = (h: StoredHost): StoredHost => {
  const out: StoredHost = {
    id: h.id,
    protocol: h.protocol,
    name: h.name,
    host: h.host,
    port: h.port,
    username: h.username,
    group: h.group,
    auth: h.auth,
    keyPath: h.keyPath,
    jumpHostId: h.jumpHostId,
    forwards: h.forwards,
    hotkey: h.hotkey,
    x11: h.x11,
    agentForward: h.agentForward,
    systemSsh: h.systemSsh,
    serial: h.serial,
    tag: h.tag,
    proxy: h.proxy,
    vault: h.vault,
    elevate: h.elevate
  }
  if (h.secret !== undefined) out.secret = h.secret
  if (h.rootSecret !== undefined) out.rootSecret = h.rootSecret
  return out
}

const toHost = (h: StoredHost): Host => ({
  id: h.id,
  protocol: h.protocol,
  name: h.name,
  host: h.host,
  port: h.port,
  username: h.username,
  group: h.group,
  auth: h.auth,
  keyPath: h.keyPath,
  hasSecret: h.secret !== undefined,
  jumpHostId: h.jumpHostId,
  forwards: h.forwards.map((f) => ({ ...f })),
  hotkey: h.hotkey,
  x11: h.x11,
  agentForward: h.agentForward,
  systemSsh: h.systemSsh,
  serial: h.serial ? { ...h.serial } : null,
  tag: h.tag,
  proxy: h.proxy ? { ...h.proxy } : null,
  vault: h.vault ? { ...h.vault } : null,
  elevate: h.elevate,
  hasRootSecret: h.rootSecret !== undefined
})

export class HostStore {
  private hosts: StoredHost[]
  /** Named groups, including empty ones; every host group is in this list. */
  private groups: string[]

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {
    const data = readJsonSafe<{ hosts?: unknown; groups?: unknown }>(file, {})
    const list = Array.isArray(data?.hosts) ? data.hosts : []
    this.hosts = list.filter(isStored).map(pick)
    const groups: string[] = []
    const addGroup = (g: unknown): void => {
      const c = cleanGroup(g)
      if (c !== null && !groups.some((x) => sameGroup(x, c))) groups.push(c)
    }
    if (Array.isArray(data?.groups)) data.groups.forEach(addGroup)
    this.hosts.forEach((h) => addGroup(h.group))
    this.groups = groups
  }

  list(): Host[] {
    return this.hosts.map(toHost)
  }

  listGroups(): string[] {
    return [...this.groups]
  }

  /** Adds a group; returns its stored spelling (existing one wins, case-insensitive). */
  addGroup(name: unknown): string {
    const g = cleanGroup(name)
    if (g === null) throw new Error('INVALID_GROUP')
    const existing = this.groups.find((x) => sameGroup(x, g))
    if (existing !== undefined) return existing
    this.persist(this.hosts, [...this.groups, g])
    return g
  }

  /** Renames a group and moves its hosts; renaming onto another group merges them. */
  renameGroup(from: unknown, to: unknown): void {
    const src = this.groups.find((x) => typeof from === 'string' && x === from)
    const dst = cleanGroup(to)
    if (src === undefined || dst === null) throw new Error('INVALID_GROUP')
    if (src === dst) return
    const merge = this.groups.find((x) => x !== src && sameGroup(x, dst))
    const target = merge ?? dst
    const groups = merge
      ? this.groups.filter((x) => x !== src)
      : this.groups.map((x) => (x === src ? dst : x))
    const hosts = this.hosts.map((h) => (h.group === src ? { ...h, group: target } : h))
    this.persist(hosts, groups)
  }

  /** Deletes a group; its hosts become ungrouped (never deleted). Unknown name is a no-op. */
  removeGroup(name: unknown): void {
    if (!this.groups.some((x) => x === name)) return
    const hosts = this.hosts.map((h) => (h.group === name ? { ...h, group: null } : h))
    this.persist(
      hosts,
      this.groups.filter((x) => x !== name)
    )
  }

  /** Moves a host into a group (created when new) or out of all groups (null). */
  moveHost(id: unknown, group: unknown): Host {
    const h = this.hosts.find((x) => x.id === id)
    if (!h) throw new Error('INVALID_HOST')
    let g: string | null = null
    let groups = this.groups
    if (group !== null) {
      const c = cleanGroup(group)
      if (c === null) throw new Error('INVALID_GROUP')
      g = this.groups.find((x) => sameGroup(x, c)) ?? c
      if (!this.groups.includes(g)) groups = [...this.groups, g]
    }
    const next = { ...h, group: g }
    this.persist(
      this.hosts.map((x) => (x.id === h.id ? next : x)),
      groups
    )
    return toHost(next)
  }

  save(input: HostInput): Host {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    const host = typeof input.host === 'string' ? input.host.trim() : ''
    const username = typeof input.username === 'string' ? input.username.trim() : ''
    if (name.length < 1 || name.length > 100) throw new Error('INVALID_HOST')
    // A leading '-' would read as an option to ssh, mstsc or an exported file's command line.
    if (host === '' || /\s/.test(host) || host.startsWith('-')) throw new Error('INVALID_HOST')
    if (username.startsWith('-') || /\p{Cc}/u.test(username)) throw new Error('INVALID_HOST')
    if (username === '' && (input.protocol ?? 'ssh') === 'ssh') throw new Error('INVALID_HOST')
    const protocol: Protocol = input.protocol ?? 'ssh'
    const serial = protocol === 'serial' ? (input.serial ?? null) : null
    if (protocol === 'serial') {
      if (!isComPort(host) || !isSerialSettings(serial)) throw new Error('INVALID_HOST')
    } else if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
      throw new Error('INVALID_HOST')
    }
    const x11 = input.x11 === true
    const agentForward = input.agentForward === true
    const systemSsh = input.systemSsh === true
    if (
      input.proxy !== undefined &&
      input.proxy !== null &&
      (!isProxySpec(input.proxy) || protocol !== 'ssh')
    )
      throw new Error('INVALID_HOST')
    // undefined keeps the saved tag, null clears it.
    if (input.tag !== undefined && input.tag !== null && !isHostTag(input.tag))
      throw new Error('INVALID_HOST')
    if ((x11 || agentForward || systemSsh) && protocol !== 'ssh') throw new Error('INVALID_HOST')
    if (!PROTOCOLS.includes(protocol)) throw new Error('INVALID_HOST')
    if (!AUTH_KINDS.includes(input.auth)) throw new Error('INVALID_HOST')
    if (!PROTOCOL_AUTH[protocol].includes(input.auth)) throw new Error('INVALID_HOST')
    // RDP may leave the user name empty: mstsc then asks for it.
    let keyPath: string | null = null
    if (input.auth === 'key') {
      if (
        typeof input.keyPath !== 'string' ||
        !isAbsoluteLocalPath(input.keyPath, process.platform === 'win32')
      ) {
        throw new Error('INVALID_HOST')
      }
      keyPath = input.keyPath
    }
    const rawGroup = typeof input.group === 'string' ? input.group.trim() : ''
    if (rawGroup.length > MAX_GROUP_NAME) throw new Error('INVALID_HOST')
    // Reuse an existing group's spelling so "Prod" and "prod" do not split.
    const group =
      rawGroup === '' ? null : (this.groups.find((x) => sameGroup(x, rawGroup)) ?? rawGroup)

    const existing = input.id === undefined ? undefined : this.hosts.find((h) => h.id === input.id)
    if (input.id !== undefined && !existing) throw new Error('INVALID_HOST')

    const wantsSecret = typeof input.secret === 'string' && input.secret !== ''
    const canHaveSecret = input.auth === 'password' || input.auth === 'key'
    const protocolChanged = existing !== undefined && existing.protocol !== protocol
    if (wantsSecret && !canHaveSecret) throw new Error('INVALID_HOST')

    const vault = input.vault === undefined ? (existing?.vault ?? null) : input.vault
    if (vault !== null) {
      if (!isVaultRef(vault) || !canHaveSecret || (protocol !== 'ssh' && protocol !== 'rdp'))
        throw new Error('INVALID_HOST')
    }

    let secret = existing?.secret
    if (
      !canHaveSecret ||
      protocolChanged ||
      (input.secret === undefined && existing?.auth !== input.auth)
    ) {
      secret = undefined
    }
    // Administrator policy: no saved passwords (the password is asked when connecting).
    if (wantsSecret && policy().disablePasswordSaving) secret = undefined
    else if (wantsSecret) {
      if (!this.cipher.available()) throw new Error('SECRETS_UNAVAILABLE')
      secret = this.cipher.encrypt(input.secret as string).toString('base64')
    } else if (input.secret === null || input.secret === '') {
      secret = undefined
    }
    // The password manager holds it: nothing of it stays in Fuyplex's file.
    if (vault !== null) secret = undefined

    if (input.elevate !== undefined && input.elevate !== null && !isElevation(input.elevate))
      throw new Error('INVALID_HOST')
    const elevate = canElevate({ protocol, systemSsh, auth: input.auth })
      ? input.elevate === undefined
        ? (existing?.elevate ?? null)
        : input.elevate
      : null
    // su asks for root's password, sudo for the user's own: one never stands in for the other.
    let rootSecret =
      elevate !== null && existing?.elevate === elevate ? existing.rootSecret : undefined
    if (input.rootSecret === null || input.rootSecret === '') rootSecret = undefined
    else if (typeof input.rootSecret === 'string' && elevate !== null) {
      if (policy().disablePasswordSaving) rootSecret = undefined
      else {
        if (!this.cipher.available()) throw new Error('SECRETS_UNAVAILABLE')
        rootSecret = this.cipher.encrypt(input.rootSecret).toString('base64')
      }
    }

    const forwards = input.forwards ?? []
    const jumpHostId = input.jumpHostId ?? null
    if (!Array.isArray(forwards) || forwards.length > MAX_FORWARDS) throw new Error('INVALID_HOST')
    if (!forwards.every(isForward)) throw new Error('INVALID_HOST')
    if (protocol !== 'ssh' && (forwards.length > 0 || jumpHostId !== null)) {
      throw new Error('INVALID_HOST')
    }
    if (jumpHostId !== null) {
      const jump = this.hosts.find((h) => h.id === jumpHostId)
      // One hop through another SSH host; never itself.
      if (!jump || jump.protocol !== 'ssh' || jumpHostId === existing?.id) {
        throw new Error('INVALID_HOST')
      }
    }

    const hotkey = input.hotkey ?? null
    if (hotkey !== null && (typeof hotkey !== 'string' || !isCanonicalChord(hotkey))) {
      throw new Error('INVALID_HOST')
    }
    if (hotkey !== null && this.hosts.some((h) => h.hotkey === hotkey && h.id !== existing?.id)) {
      throw new Error('HOTKEY_TAKEN')
    }

    const next: StoredHost = {
      id: existing?.id ?? crypto.randomUUID(),
      protocol,
      name,
      host: protocol === 'serial' ? host.toUpperCase() : host,
      port: protocol === 'serial' ? 0 : input.port,
      username,
      group,
      auth: input.auth,
      keyPath,
      jumpHostId,
      forwards: forwards.map(cleanForward),
      hotkey,
      x11,
      agentForward,
      systemSsh,
      serial: serial ? { ...serial } : null,
      tag: input.tag === undefined ? (existing?.tag ?? null) : input.tag,
      proxy:
        protocol !== 'ssh'
          ? null
          : input.proxy === undefined
            ? (existing?.proxy ?? null)
            : input.proxy,
      vault: vault ? { ...vault } : null,
      elevate
    }
    if (secret !== undefined) next.secret = secret
    if (rootSecret !== undefined) next.rootSecret = rootSecret

    // A host that stops being SSH can no longer be a jump host for others.
    const others = (list: StoredHost[]): StoredHost[] =>
      protocol === 'ssh'
        ? list
        : list.map((h) => (h.jumpHostId === next.id ? { ...h, jumpHostId: null } : h))
    this.persist(
      others(
        existing ? this.hosts.map((h) => (h.id === next.id ? next : h)) : [...this.hosts, next]
      ),
      group !== null && !this.groups.includes(group) ? [...this.groups, group] : this.groups
    )
    return toHost(next)
  }

  remove(id: string): void {
    if (!this.hosts.some((h) => h.id === id)) return
    this.persist(
      this.hosts
        .filter((h) => h.id !== id)
        .map((h) => (h.jumpHostId === id ? { ...h, jumpHostId: null } : h)),
      this.groups
    )
  }

  getSecret(id: string): string | null {
    return this.reveal(id, this.hosts.find((x) => x.id === id)?.secret)
  }

  /** The saved password for the host's `elevate`, or null. */
  getRootSecret(id: string): string | null {
    return this.reveal(id, this.hosts.find((x) => x.id === id)?.rootSecret)
  }

  private reveal(id: string, sealed: string | undefined): string | null {
    if (sealed === undefined || policy().disablePasswordSaving) return null
    try {
      return this.cipher.decrypt(Buffer.from(sealed, 'base64'))
    } catch (err) {
      console.error('host secret decrypt failed', id, err)
      return null
    }
  }

  /** Every saved secret in plain text (for re-encryption when the master password changes). */
  allSecrets(): Map<string, string> {
    const out = new Map<string, string>()
    for (const h of this.hosts) {
      // A secret that cannot be read must stop the switch, or it would be lost.
      if (h.secret !== undefined)
        out.set(h.id, this.cipher.decrypt(Buffer.from(h.secret, 'base64')))
      if (h.rootSecret !== undefined)
        out.set(rootSecretKey(h.id), this.cipher.decrypt(Buffer.from(h.rootSecret, 'base64')))
    }
    return out
  }

  /** Saves `plain` again through the cipher as it is now. */
  rewriteSecrets(plain: Map<string, string>): void {
    const seal = (s: string): string => this.cipher.encrypt(s).toString('base64')
    const next = this.hosts.map((h) => {
      const secret = plain.get(h.id)
      const root = plain.get(rootSecretKey(h.id))
      return {
        ...h,
        ...(secret === undefined ? {} : { secret: seal(secret) }),
        ...(root === undefined ? {} : { rootSecret: seal(root) })
      }
    })
    this.persist(next, this.groups)
  }

  private persist(next: StoredHost[], groups: string[]): void {
    writeJsonAtomic(this.file, { version: 2, groups, hosts: next })
    this.hosts = next
    this.groups = groups
  }
}
