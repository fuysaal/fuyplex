import type { Host, Snippet } from '../../shared/types'
import { rootSecretKey } from '../store/hosts'
import type { BackupSection } from '../../shared/backup'
import { isWorkspace, type Workspace } from '../../shared/snapshot'
import { isPortableHost, safeForExport, toPortable, type PortableHost } from './portable'
import { isSealed, seal, type Sealed } from './seal'

/**
 * A Fuyplex backup (.fuyplex): plain JSON, readable and diffable, so nothing is
 * locked in. Passwords appear only inside `secrets`, sealed with a passphrase.
 */
export interface Bundle {
  format: 'fuyplex-backup'
  version: 1
  created: string
  app: string
  hosts?: PortableHost[]
  groups?: string[]
  settings?: Record<string, unknown>
  keybindings?: Record<string, unknown>
  snippets?: Array<Omit<Snippet, 'id'>>
  workspaces?: Workspace[]
  knownHosts?: Array<{ host: string; port: number; fingerprint: string }>
  secrets?: Sealed
}

export const MAX_BUNDLE = 20 * 1024 * 1024

export interface BundleState {
  hosts: Host[]
  groups: string[]
  secret(id: string): string | null
  rootSecret(id: string): string | null
  settings: object
  keybindings: Record<string, unknown>
  snippets: Snippet[]
  workspaces: Workspace[]
  knownHosts: Array<{ host: string; port: number; fingerprint: string }>
}

/** Machine-specific settings that are not carried to another PC. */
const LOCAL_SETTINGS = ['logDir'] as const

export function buildBundle(
  st: BundleState,
  o: { sections: BackupSection[]; passphrase: string | null; home: string; app: string; now: Date }
): Bundle {
  const has = (s: BackupSection): boolean => o.sections.includes(s)
  const b: Bundle = {
    format: 'fuyplex-backup',
    version: 1,
    created: o.now.toISOString(),
    app: o.app
  }
  if (has('hosts')) {
    b.hosts = st.hosts.map((h) => toPortable(h, o.home))
    b.groups = [...st.groups]
    if (o.passphrase !== null) {
      const secrets: Record<string, string> = {}
      for (const h of st.hosts) {
        const s = h.hasSecret ? st.secret(h.id) : null
        if (s !== null) secrets[h.id] = s
        const root = h.hasRootSecret ? st.rootSecret(h.id) : null
        if (root !== null) secrets[rootSecretKey(h.id)] = root
      }
      b.secrets = seal(secrets, o.passphrase)
    }
  }
  if (has('settings')) {
    const s: Record<string, unknown> = { ...(st.settings as Record<string, unknown>) }
    for (const k of LOCAL_SETTINGS) delete s[k]
    b.settings = s
  }
  if (has('keybindings')) b.keybindings = { ...st.keybindings }
  if (has('snippets'))
    b.snippets = st.snippets.map(({ name, command, run, macro, bar }) => ({
      name,
      command,
      run,
      ...(macro ? { macro } : {}),
      ...(bar ? { bar } : {})
    }))
  if (has('workspaces')) b.workspaces = structuredClone(st.workspaces)
  if (has('knownHosts')) b.knownHosts = st.knownHosts.map((k) => ({ ...k }))
  return b
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isSnippetLike = (v: unknown): v is Omit<Snippet, 'id'> =>
  isObj(v) &&
  typeof v.name === 'string' &&
  v.name.trim() !== '' &&
  v.name.length <= 80 &&
  typeof v.command === 'string' &&
  v.command !== '' &&
  v.command.length <= 10_000 &&
  typeof v.run === 'boolean' &&
  (v.macro === undefined || typeof v.macro === 'boolean') &&
  (v.bar === undefined || typeof v.bar === 'boolean')

const isKnown = (v: unknown): v is { host: string; port: number; fingerprint: string } =>
  isObj(v) &&
  typeof v.host === 'string' &&
  /^[^\s[\]]{1,255}$/.test(v.host) &&
  typeof v.port === 'number' &&
  Number.isInteger(v.port) &&
  v.port >= 1 &&
  v.port <= 65535 &&
  typeof v.fingerprint === 'string' &&
  /^SHA256:[A-Za-z0-9+/]{43}$/.test(v.fingerprint)

/**
 * Reads a backup. Entries that fail their check are dropped and counted in
 * `dropped`, so one bad host never sinks the whole file.
 */
export function parseBundle(text: string): { bundle: Bundle; dropped: number } {
  let v: unknown
  try {
    v = JSON.parse(text.replace(/^\ufeff/, ''))
  } catch {
    throw new Error('NOT_A_BACKUP')
  }
  if (!isObj(v) || v.format !== 'fuyplex-backup') throw new Error('NOT_A_BACKUP')
  if (v.version !== 1) throw new Error('BACKUP_TOO_NEW')
  let dropped = 0
  const list = <T>(x: unknown, ok: (e: unknown) => e is T, max: number): T[] | undefined => {
    if (x === undefined) return undefined
    if (!Array.isArray(x)) {
      dropped++
      return undefined
    }
    const good = x.slice(0, max).filter(ok)
    dropped += Math.min(x.length, max) - good.length + Math.max(0, x.length - max)
    return good
  }
  const b: Bundle = {
    format: 'fuyplex-backup',
    version: 1,
    created: typeof v.created === 'string' ? v.created.slice(0, 40) : '',
    app: typeof v.app === 'string' ? v.app.slice(0, 40) : ''
  }
  b.hosts = list(v.hosts, isPortableHost, 5000)
  b.groups = list(
    v.groups,
    (g): g is string => typeof g === 'string' && g.trim() !== '' && g.length <= 100,
    1000
  )
  if (isObj(v.settings)) b.settings = v.settings
  if (isObj(v.keybindings)) b.keybindings = v.keybindings
  b.snippets = list(v.snippets, isSnippetLike, 1000)
  b.workspaces = list(v.workspaces, isWorkspace, 100)
  b.knownHosts = list(v.knownHosts, isKnown, 10_000)
  if (v.secrets !== undefined) {
    if (isSealed(v.secrets)) b.secrets = v.secrets
    else dropped++
  }
  for (const k of Object.keys(b) as Array<keyof Bundle>) if (b[k] === undefined) delete b[k]
  return { bundle: b, dropped }
}

/* ---------------- Plain exports: OpenSSH config, CSV ---------------- */

/** "Web server (prod)" → "Web-server-prod"; unique within one file. */
function aliases(hosts: PortableHost[]): Map<string, string> {
  const out = new Map<string, string>()
  const used = new Set<string>()
  for (const h of hosts) {
    const base =
      h.name
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'host'
    let a = base
    for (let i = 2; used.has(a.toLowerCase()); i++) a = `${base}-${i}`
    used.add(a.toLowerCase())
    out.set(h.ref, a)
  }
  return out
}

/** SSH hosts as an OpenSSH config, usable by ssh, VS Code, WinSCP, Termius… */
export function toSshConfig(hosts: PortableHost[], now: Date): string {
  const ssh = hosts.filter((h) => h.protocol === 'ssh' && safeForExport(h))
  const names = aliases(ssh)
  const q = (s: string): string => (/\s/.test(s) ? `"${s}"` : s)
  const lines = [`# Exported from Fuyplex on ${now.toISOString().slice(0, 10)}`, '']
  for (const h of ssh) {
    lines.push(`Host ${names.get(h.ref)}`)
    if (h.group) lines.push(`    # Group: ${h.group.replace(/[\r\n]/g, ' ')}`)
    lines.push(`    HostName ${h.host}`)
    if (h.port !== 22) lines.push(`    Port ${h.port}`)
    if (h.username) lines.push(`    User ${q(h.username)}`)
    if (h.auth === 'key' && h.keyPath) {
      lines.push(`    IdentityFile ${q(h.keyPath.replace(/\\/g, '/'))}`)
      lines.push('    IdentitiesOnly yes')
    }
    if (h.auth === 'kerberos') lines.push('    GSSAPIAuthentication yes')
    const jump = h.jumpRef ? names.get(h.jumpRef) : undefined
    if (jump) lines.push(`    ProxyJump ${jump}`)
    for (const f of h.forwards) {
      if (f.type === 'L') lines.push(`    LocalForward ${f.bindPort} ${f.host}:${f.port}`)
      if (f.type === 'R') lines.push(`    RemoteForward ${f.bindPort} ${f.host}:${f.port}`)
      if (f.type === 'D') lines.push(`    DynamicForward ${f.bindPort}`)
    }
    if (h.x11) lines.push('    ForwardX11 yes')
    lines.push('')
  }
  return lines.join('\n')
}

const csvCell = (s: string | number): string => {
  const t = String(s)
  // A leading = + - @ would run as a formula in Excel (CSV injection).
  const safe = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Host inventory for a spreadsheet (no passwords). */
export function toCsv(hosts: PortableHost[]): string {
  const rows = [['name', 'protocol', 'host', 'port', 'user', 'group']]
  for (const h of hosts)
    rows.push([h.name, h.protocol, h.host, String(h.port), h.username, h.group ?? ''])
  return '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
