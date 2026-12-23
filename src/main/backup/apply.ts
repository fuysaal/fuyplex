import fs from 'node:fs'
import path from 'node:path'
import { rootSecretKey, type HostStore } from '../store/hosts'
import type { SnippetStore } from '../store/snippets'
import type { WorkspaceStore } from '../store/layouts'
import type { KnownHosts } from '../store/knownHosts'
import type { Host, HostInput, Settings } from '../../shared/types'
import type { BackupSection, ImportPreview, ImportRequest, ImportResult } from '../../shared/backup'
import { diffBindings, isAction, isCanonicalChord, mergeBindings } from '../../shared/actions'
import { isAbsoluteLocalPath, isNetworkPath } from '../../shared/keyPath'
import { parseSettingsInput } from '../store/settings'
import type { Bundle } from './bundle'
import { localKey, sameConnection, type PortableHost } from './portable'
import { unseal } from './seal'

/** A file read and checked, waiting for the user to confirm the import. */
export interface Pending {
  kind: string
  bundle: Bundle
  warnings: string[]
}

export function preview(
  token: string,
  p: Pending,
  existing: Host[],
  o: { home: string; exists(f: string): boolean }
): ImportPreview {
  const b = p.bundle
  const counts: ImportPreview['counts'] = {}
  if (b.hosts) counts.hosts = b.hosts.length
  if (b.settings) counts.settings = Object.keys(b.settings).length
  if (b.keybindings) counts.keybindings = Object.keys(b.keybindings).length
  if (b.snippets) counts.snippets = b.snippets.length
  if (b.workspaces) counts.workspaces = b.workspaces.length
  if (b.knownHosts) counts.knownHosts = b.knownHosts.length
  const hosts = b.hosts ?? []
  const missingKeys = hosts.filter((h) => {
    const k = localKey(h.keyPath, o.home)
    // A network path is never even looked at: that alone would sign in to its server.
    return h.auth === 'key' && k !== null && (isNetworkPath(k) || !o.exists(k))
  }).length
  const warnings = [...p.warnings]
  if (missingKeys)
    warnings.push(
      `${missingKeys} host(s) use a key file that is not on this PC: copy your keys to the same place (usually ~\\.ssh)`
    )
  return {
    token,
    kind: p.kind,
    created: b.created || null,
    hasSecrets: b.secrets !== undefined,
    counts,
    duplicates: hosts.filter((h) => existing.some((e) => sameConnection(e, h))).length,
    vaultRefs: hosts.filter((h) => h.vault).length,
    warnings
  }
}

export interface ApplyDeps {
  hosts: HostStore
  snippets: SnippetStore
  workspaces: WorkspaceStore
  knownHosts: KnownHosts
  home: string
  localUser: string
  exists(f: string): boolean
  /** Writes merged settings; returns false when nothing could be taken. */
  settings(imported: Record<string, unknown>, warn: (w: string) => void): boolean
  keybindings(imported: Record<string, unknown>, warn: (w: string) => void): boolean
}

const reason = (e: unknown): string => {
  const m = e instanceof Error ? e.message : ''
  return m === 'HOTKEY_TAKEN'
    ? 'its shortcut is taken'
    : m === 'SECRETS_UNAVAILABLE'
      ? 'Windows could not store its password'
      : 'its details are not valid'
}

const inputOf = (h: Host): HostInput => ({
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
})

/** Replaces every `hostId` that names an imported host with its new id. */
function remapHostIds<T>(v: T, ids: Map<string, string>): T {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk)
    if (typeof x !== 'object' || x === null) return x
    const out: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(x))
      out[k] = k === 'hostId' && typeof val === 'string' ? (ids.get(val) ?? val) : walk(val)
    return out
  }
  return walk(v) as T
}

export function applyImport(
  p: Pending,
  req: ImportRequest,
  d: ApplyDeps
): Omit<ImportResult, 'backupDir'> {
  const b = p.bundle
  const want = (s: BackupSection): boolean => req.sections.includes(s)
  const warnings: string[] = []
  const warn = (w: string): void => {
    if (warnings.length < 200) warnings.push(w)
  }
  let added = 0
  let updated = 0
  let skipped = 0
  const ids = new Map<string, string>()

  if (want('hosts') && b.hosts) {
    const secrets =
      b.secrets && req.passphrase !== null
        ? unseal(b.secrets, req.passphrase)
        : ({} as Record<string, string>)
    if (b.secrets && req.passphrase === null)
      warn('Saved passwords were left out (no passphrase given)')
    for (const g of b.groups ?? []) {
      try {
        d.hosts.addGroup(g)
      } catch {
        /* invalid group name: its hosts still come */
      }
    }
    const imported: PortableHost[] = []
    for (const h of b.hosts) {
      const now = d.hosts.list()
      const dup = now.find((e) => sameConnection(e, h))
      if (dup && req.duplicates === 'skip') {
        ids.set(h.ref, dup.id)
        skipped++
        continue
      }
      let username = h.username
      if (h.protocol === 'ssh' && username === '') {
        username = d.localUser
        warn(`${h.name}: no user name in the file; “${username}” was used`)
      }
      let auth = h.auth
      let keyPath = localKey(h.keyPath, d.home)
      if (auth === 'key' && keyPath !== null && isNetworkPath(keyPath)) {
        warn(`${h.name}: its key is on a network path, which is never imported; password login set`)
        auth = 'password'
        keyPath = null
      }
      if (
        auth === 'key' &&
        (keyPath === null || !isAbsoluteLocalPath(keyPath, process.platform === 'win32'))
      ) {
        warn(
          `${h.name}: key path “${h.keyPath ?? ''}” is not a full Windows path; password login set`
        )
        auth = 'password'
        keyPath = null
      }
      if (auth !== 'key') keyPath = null
      let hotkey = h.hotkey
      if (hotkey && now.some((e) => e.hotkey === hotkey && e.id !== dup?.id)) {
        warn(`${h.name}: shortcut already used by another host; left empty`)
        hotkey = null
      }
      const input: HostInput = {
        id: dup?.id,
        protocol: h.protocol,
        name: h.name.trim() || h.host,
        host: h.host,
        port: h.port,
        username,
        group: h.group,
        auth,
        keyPath,
        // Set in the second pass, once every host has its id here.
        jumpHostId: dup && now.some((e) => e.id === dup.jumpHostId) ? dup.jumpHostId : null,
        forwards: h.protocol === 'ssh' ? h.forwards : [],
        hotkey,
        x11: h.protocol === 'ssh' && h.x11,
        // Lets the server use this PC's keys: never turned on from a file; a host
        // already here keeps its own choice.
        agentForward: dup?.agentForward ?? false,
        systemSsh: h.protocol === 'ssh' && h.systemSsh === true,
        serial: h.serial,
        tag: h.tag ?? null,
        // A proxy command would run a program on connect: never taken from a file.
        proxy: h.protocol === 'ssh' && h.proxy && h.proxy.type !== 'command' ? h.proxy : null,
        // A password-manager entry would hand that secret to the file's server on connect:
        // taken only when the user keeps them (their own backup, the sync folder); otherwise a
        // host already here keeps its own (where the store takes one).
        vault:
          (req.keepVault ? h.vault : dup?.vault) &&
          (h.protocol === 'ssh' || h.protocol === 'rdp') &&
          (auth === 'password' || auth === 'key')
            ? ((req.keepVault ? h.vault : dup?.vault) ?? null)
            : null,
        elevate:
          h.protocol === 'ssh'
            ? h.elevate === undefined
              ? (dup?.elevate ?? null)
              : h.elevate
            : null,
        // Root's saved password never follows a host to another address, nor sudo's to
        // another user.
        rootSecret:
          dup &&
          dup.host.toLowerCase() === h.host.toLowerCase() &&
          dup.port === h.port &&
          (dup.elevate !== 'sudo' || dup.username === username)
            ? undefined
            : null
      }
      if (h.vault && !req.keepVault && !dup?.vault)
        warn(
          `${h.name}: its password-manager entry was left out (never imported); choose it again in Edit host`
        )
      if (h.agentForward && !dup?.agentForward)
        warn(
          `${h.name}: agent forwarding was left off (never imported); turn it on in the host if you trust the server`
        )
      if (h.proxy?.type === 'command')
        warn(
          `${h.name}: its proxy command was left out (commands are never imported); set it again if you trust it`
        )
      const secret = secrets[h.ref]
      if (secret !== undefined && (auth === 'password' || auth === 'key')) input.secret = secret
      const root = secrets[rootSecretKey(h.ref)]
      if (root !== undefined && input.elevate) input.rootSecret = root
      try {
        const saved = d.hosts.save(input)
        ids.set(h.ref, saved.id)
        imported.push(h)
        if (dup) updated++
        else added++
      } catch (e) {
        warn(`${h.name}: not imported, ${reason(e)}`)
        skipped++
      }
    }
    for (const h of imported) {
      if (h.jumpRef === null) continue
      const own = ids.get(h.ref)
      const jump = ids.get(h.jumpRef)
      const cur = d.hosts.list().find((x) => x.id === own)
      if (!cur) continue
      if (!jump || jump === own) {
        warn(`${h.name}: its jump host was not imported; connect directly or set one in Edit host`)
        continue
      }
      try {
        d.hosts.save({ ...inputOf(cur), jumpHostId: jump })
      } catch {
        warn(`${h.name}: its jump host is not an SSH host; left empty`)
      }
    }
  }

  if (want('snippets') && b.snippets) {
    for (const s of b.snippets) {
      const same = d.snippets
        .list()
        .find((x) => x.name.toLowerCase() === s.name.trim().toLowerCase())
      if (same && (same.command === s.command || req.duplicates === 'skip')) {
        skipped++
        continue
      }
      try {
        d.snippets.save({
          id: same?.id,
          name: s.name,
          command: s.command,
          run: s.run,
          macro: s.macro,
          bar: s.bar
        })
        if (same) updated++
        else added++
      } catch {
        warn(`Snippet “${s.name}”: not imported (limit reached or not valid)`)
        skipped++
      }
    }
  }

  if (want('workspaces') && b.workspaces) {
    for (const w of b.workspaces) {
      const same = d.workspaces.list().find((x) => x.name.toLowerCase() === w.name.toLowerCase())
      if (same && req.duplicates === 'skip') {
        skipped++
        continue
      }
      try {
        d.workspaces.save({ id: same?.id, name: w.name, snapshot: remapHostIds(w.snapshot, ids) })
        if (same) updated++
        else added++
      } catch {
        warn(`Workspace “${w.name}”: not imported (limit reached or not valid)`)
        skipped++
      }
    }
  }

  if (want('knownHosts') && b.knownHosts) {
    let conflicts = 0
    for (const k of b.knownHosts) {
      const state = d.knownHosts.check(k.host, k.port, k.fingerprint)
      if (state === 'new') {
        d.knownHosts.trust(k.host, k.port, k.fingerprint)
        added++
      } else if (state === 'changed') conflicts++
    }
    // Never replace a key this PC already trusts: a changed key is the warning sign of an attack.
    if (conflicts)
      warn(
        `${conflicts} server key(s) differ from the ones trusted here; the keys on this PC were kept`
      )
  }

  const settingsChanged = want('settings') && b.settings ? d.settings(b.settings, warn) : false
  const keybindingsChanged =
    want('keybindings') && b.keybindings ? d.keybindings(b.keybindings, warn) : false

  return { added, updated, skipped, warnings, settingsChanged, keybindingsChanged }
}

/**
 * Imported settings over the current ones, key by key: a value that is not
 * valid, or names a program or folder missing on this PC, is left out.
 */
/** Safety switches an imported file may turn on but never off. */
const KEEP_ON = [
  'pasteWarning',
  'productionGuard',
  'agentConfirmRisky',
  'sshAuditEnabled',
  'shellTelemetryOff',
  'lockEnabled',
  'confirmClose',
  'redactLogs'
] as const
/** Switches that open something up: an imported file may turn them off but never on. */
const KEEP_OFF = ['listenerEnabled', 'osc52Enabled', 'aiEnabled'] as const

export function mergeSettings(
  current: Settings,
  imported: Record<string, unknown>,
  check: { shell(s: string): boolean; file(f: string): boolean },
  warn: (w: string) => void
): Settings {
  let out: Settings = { ...current }
  for (const [k, v] of Object.entries(imported)) {
    if (!(k in current) || k === 'logDir') continue
    if (k === 'shell' && typeof v === 'string' && !check.shell(v)) {
      warn(`Shell “${v}” is not on this PC; the current one was kept`)
      continue
    }
    // A program path from a file (e.g. one planted in a shared sync folder) would run on
    // the next remote edit: never imported.
    if (k === 'externalEditor') {
      if (v !== current.externalEditor)
        warn('The external editor is never imported; pick it again in Settings > Connections')
      continue
    }
    if ((KEEP_ON as readonly string[]).includes(k) && v === false && current[k as keyof Settings]) {
      warn(`“${k}” stays on: an imported file cannot turn a safety check off`)
      continue
    }
    if (
      (KEEP_OFF as readonly string[]).includes(k) &&
      v === true &&
      !current[k as keyof Settings]
    ) {
      warn(`“${k}” stays off: an imported file cannot turn it on`)
      continue
    }
    try {
      out = parseSettingsInput({ ...out, [k]: v })
    } catch {
      warn(`Setting “${k}” was not valid and was skipped`)
    }
  }
  return out
}

/** Imported shortcut changes over the user's own: the file wins where both set a key. */
export function mergeKeybindings(
  current: Record<string, unknown>,
  imported: Record<string, unknown>,
  warn: (w: string) => void
): Record<string, unknown> {
  const good: Record<string, unknown> = {}
  let bad = 0
  for (const [chord, action] of Object.entries(imported).slice(0, 500)) {
    if (isCanonicalChord(chord) && (action === null || isAction(action))) good[chord] = action
    else bad++
  }
  if (bad) warn(`${bad} shortcut(s) were not valid in this version and were skipped`)
  return diffBindings(mergeBindings({ ...current, ...good }))
}

/** Copies the data files aside before an import; keeps the newest 10 copies. */
export function backupBeforeImport(userData: string, now: Date): string {
  const root = path.join(userData, 'backups')
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  const dir = path.join(root, `before-import-${stamp}`)
  fs.mkdirSync(dir, { recursive: true })
  for (const f of [
    'hosts.json',
    'settings.json',
    'keybindings.json',
    'snippets.json',
    'workspaces.json',
    'known_hosts'
  ]) {
    try {
      fs.copyFileSync(path.join(userData, f), path.join(dir, f))
    } catch {
      /* file not created yet */
    }
  }
  const old = fs
    .readdirSync(root)
    .filter((n) => n.startsWith('before-import-'))
    .sort()
    .reverse()
    .slice(10)
  for (const n of old) fs.rmSync(path.join(root, n), { recursive: true, force: true })
  return dir
}
