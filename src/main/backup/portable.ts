import { isVaultRef, type VaultRef } from '../../shared/vault'
import path from 'node:path'
import {
  MAX_FORWARDS,
  PROTOCOLS,
  PROTOCOL_AUTH,
  isComPort,
  isElevation,
  isHostTag,
  isProxySpec,
  isSerialSettings,
  type AuthKind,
  type Forward,
  type Host,
  type Elevation,
  type HostTag,
  type ProxySpec,
  type Protocol,
  type SerialSettings
} from '../../shared/types'
import { isForward } from '../store/hosts'
import { isCanonicalChord } from '../../shared/actions'

/**
 * A host as it travels between PCs: `ref` names it inside one file (jump hosts
 * and workspaces point at it); the importing PC gives it its own id.
 */
export interface PortableHost {
  ref: string
  protocol: Protocol
  name: string
  host: string
  port: number
  username: string
  group: string | null
  auth: AuthKind
  /** "~\.ssh\id_ed25519" when under the home folder, so it fits another account. */
  keyPath: string | null
  jumpRef: string | null
  forwards: Forward[]
  hotkey: string | null
  x11: boolean
  /**
   * Read from foreign files only, to warn that it was left off: agent forwarding is
   * never imported. Not written to backups.
   */
  agentForward?: boolean
  /** Absent in backups from before Windows OpenSSH hosts. */
  systemSsh?: boolean
  serial: SerialSettings | null
  /** Absent in backups from before tags. */
  tag?: HostTag | null
  /** Absent in backups from before proxies. */
  proxy?: ProxySpec | null
  /** Password manager entry (a reference, never the password); absent before them. */
  vault?: VaultRef | null
  /** Become root after the login; absent in backups from before it. */
  elevate?: Elevation | null
}

/** C:\Users\me\.ssh\id → ~\.ssh\id (other paths unchanged). */
export function portableKey(p: string | null, home: string): string | null {
  if (p === null) return null
  const h = home.replace(/[\\/]+$/, '')
  return p.toLowerCase().startsWith(h.toLowerCase() + '\\') ? '~' + p.slice(h.length) : p
}

/** ~\.ssh\id or ~/.ssh/id → <home>\.ssh\id; an absolute Windows path stays. */
export function localKey(p: string | null, home: string): string | null {
  if (p === null) return null
  if (/^~[\\/]/.test(p)) return path.win32.join(home, p.slice(2))
  return p
}

export function toPortable(h: Host, home: string): PortableHost {
  return {
    ref: h.id,
    protocol: h.protocol,
    name: h.name,
    host: h.host,
    port: h.port,
    username: h.username,
    group: h.group,
    auth: h.auth,
    keyPath: portableKey(h.keyPath, home),
    jumpRef: h.jumpHostId,
    forwards: h.forwards.map((f) => ({ ...f })),
    hotkey: h.hotkey,
    x11: h.x11,
    systemSsh: h.systemSsh,
    serial: h.serial ? { ...h.serial } : null,
    tag: h.tag,
    proxy: h.proxy,
    vault: h.vault ? { ...h.vault } : null,
    elevate: h.elevate
  }
}

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

/** Shape check for hosts read from a file; HostStore.save validates the rest. */
export function isPortableHost(v: unknown): v is PortableHost {
  if (typeof v !== 'object' || v === null) return false
  const h = v as Record<string, unknown>
  return (
    str(h.ref, 64) &&
    h.ref !== '' &&
    PROTOCOLS.includes(h.protocol as Protocol) &&
    str(h.name, 100) &&
    str(h.host, 255) &&
    typeof h.port === 'number' &&
    Number.isInteger(h.port) &&
    str(h.username, 255) &&
    (h.group === null || str(h.group, 100)) &&
    PROTOCOL_AUTH[h.protocol as Protocol].includes(h.auth as AuthKind) &&
    (h.keyPath === null || str(h.keyPath, 1024)) &&
    (h.jumpRef === null || str(h.jumpRef, 64)) &&
    Array.isArray(h.forwards) &&
    h.forwards.length <= MAX_FORWARDS &&
    h.forwards.every(isForward) &&
    (h.hotkey === null || (typeof h.hotkey === 'string' && isCanonicalChord(h.hotkey))) &&
    typeof h.x11 === 'boolean' &&
    (h.agentForward === undefined || typeof h.agentForward === 'boolean') &&
    (h.systemSsh === undefined || typeof h.systemSsh === 'boolean') &&
    (h.tag === undefined || h.tag === null || isHostTag(h.tag)) &&
    (h.proxy === undefined || h.proxy === null || isProxySpec(h.proxy)) &&
    (h.vault === undefined || h.vault === null || isVaultRef(h.vault)) &&
    (h.elevate === undefined || h.elevate === null || isElevation(h.elevate)) &&
    (h.protocol === 'serial' ? isComPort(h.host) && isSerialSettings(h.serial) : h.serial === null)
  )
}

/** Same server: protocol, address, port and user name. */
export const sameConnection = (
  a: { protocol: Protocol; host: string; port: number; username: string },
  b: { protocol: Protocol; host: string; port: number; username: string }
): boolean =>
  a.protocol === b.protocol &&
  a.host.toLowerCase() === b.host.toLowerCase() &&
  a.port === b.port &&
  a.username === b.username

/** A blank host for importers to fill in. */
export const blankHost = (ref: string, o: Partial<PortableHost>): PortableHost => ({
  ref,
  protocol: 'ssh',
  name: '',
  host: '',
  port: 22,
  username: '',
  group: null,
  auth: 'password',
  keyPath: null,
  jumpRef: null,
  forwards: [],
  hotkey: null,
  x11: false,
  serial: null,
  ...o
})

/** A word other programs read as one argument: no leading '-', blank, quote or control character. */
const plainWord = (v: string): boolean => !v.startsWith('-') && !/[\s"'`\p{Cc}]/u.test(v)
/**
 * Whether a host can be written into another program's file (ssh config, PuTTY .reg, Ansible,
 * Windows Terminal). A hostile backup could carry "-oProxyCommand=…" as a host or a line break in
 * a user name; those hosts are left out instead of becoming commands.
 */
export function safeForExport(h: PortableHost): boolean {
  if (!plainWord(h.host) || (h.username !== '' && !plainWord(h.username))) return false
  return h.keyPath === null || !/["\p{Cc}]/u.test(h.keyPath)
}
