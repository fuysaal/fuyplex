import { randomBytes, randomUUID } from 'node:crypto'
import type { TransferUi } from './transfer'
import {
  containerCwd,
  createProgramSession,
  execCommand,
  findTools,
  listContainers,
  realExec
} from './containers'
import type { Session } from './sessions/types'
import { containerTitle, isContainerTarget } from '../shared/containers'
import { registerPasswordManagerIpc } from './pwmanager/ipc'
import type { PasswordManagers } from './pwmanager'
import type { VaultRef } from '../shared/vault'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron'
import { IPC } from '../shared/ipc'
import { parseTarget } from '../shared/target'
import { diffBindings, isAction, isCanonicalChord, mergeBindings } from '../shared/actions'
import {
  DEFAULT_SETTINGS,
  loadKeybindings,
  loadSettings,
  parseSettingsInput
} from './store/settings'
import { writeJsonAtomic } from './store/jsonFile'
import {
  createPtySession,
  installedShells,
  findShell,
  isKnownShell,
  resolveShell,
  which,
  type PromptSpec
} from './sessions/pty'
import { createSshSession, type SshOptions, type SshTarget } from './sessions/ssh'
import { openRdp, windowsRdpDeps, type RdpDeps } from './sessions/rdp'
import { isLogOpen, openSessionLog, type SessionLog } from './sessions/sessionLog'
import { createTelnetSession } from './sessions/telnet'
import { applyPolicy, policy, policySummary } from './policy'
import { createSerialSession, listSerialPorts } from './sessions/serial'
import {
  isLogName,
  listLogs,
  pruneLogs,
  readCast,
  readLog,
  retentionMs,
  siblings,
  verifyLog
} from './sessions/logStore'

/** RDP helpers: temp .rdp files and the ledger of credentials Fuyplex added. */
export const rdpDeps = (): RdpDeps =>
  windowsRdpDeps(
    path.join(app.getPath('temp'), 'fuyplex-rdp'),
    path.join(app.getPath('userData'), 'rdp-credentials.json')
  )
import { registerSftpIpc, type SftpManager } from './sftp/ipc'
import { SessionStore, WorkspaceStore } from './store/layouts'
import { registerBackupIpc } from './backup/ipc'
import { registerProjectIpc } from './projectIpc'
import { ListenerManager, upgradeCommands } from './sessions/listener'
import { resolveAgent } from './sessions/agents'
import { SystemSshHosts } from './sessions/systemSshHost'
import { loadNodePty } from './sessions/pty'
import { ELEVATE_CANCELLED_EXIT, canElevate } from './sessions/elevated'
import { testHooksAllowed } from './testHooks'
import { defaultLaunch, type ElevatedDeps } from './sessions/elevatedPty'
import { auditRdp } from './sessions/rdpProbe'
import { closeTunnel, listTunnels } from './sessions/tunnels'
import { ProjectStore } from './store/projects'
import { inScope } from '../shared/scope'

let scopeCheck: ((id: string, host: string) => void) | null = null
let listenerRef: ListenerManager | null = null
let systemSshRef: SystemSshHosts | null = null
export const closeListeners = (): void => {
  listenerRef?.closeAll()
  systemSshRef?.close()
}
import { detectEditors } from './editors'
import { applyGlobalHotkey, globalHotkeyStatus } from './globalHotkey'
import { SessionKeeper, type Windows } from './windows'
import { HistoryStore } from './store/history'
import type { Vault } from './lock/vault'
import { generateKey, installKey, isKeyComment, isKeyName, listKeys } from './sshKeys'
import { promptParts, shortHost } from '../shared/prompt'
import type { SnippetStore } from './store/snippets'
import type { SessionManager } from './sessions/manager'
import type { HostStore } from './store/hosts'
import type { KnownHosts } from './store/knownHosts'
import type { PromptBroker } from './prompts'
import {
  PROTOCOLS,
  isElevation,
  isShellId,
  type AuthKind,
  type HostInput,
  type Protocol,
  type Settings,
  type ShellInfo,
  DEFAULT_SERIAL
} from '../shared/types'

const MAX_DATA = 1024 * 1024

const isDim = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 1000

const isObj = (p: unknown): p is Record<string, unknown> => typeof p === 'object' && p !== null

const MAX_TARGET = 1024
const MAX_BINDINGS = 500

/** Validate a keybindings diff from the renderer; throws INVALID_ARGS. */
function parseKeybindingsDiff(p: unknown): Record<string, unknown> {
  if (!isObj(p) || Array.isArray(p)) throw new Error('INVALID_ARGS')
  const entries = Object.entries(p)
  if (entries.length > MAX_BINDINGS) throw new Error('INVALID_ARGS')
  for (const [chord, action] of entries)
    if (!isCanonicalChord(chord) || !(action === null || isAction(action)))
      throw new Error('INVALID_ARGS')
  return p
}

function localUsername(): string {
  try {
    return os.userInfo().username
  } catch {
    return process.env.USERNAME ?? ''
  }
}

const AUTH: readonly unknown[] = ['password', 'key', 'agent', 'interactive', 'kerberos']

function parseHostInput(p: unknown): HostInput {
  if (!isObj(p)) throw new Error('INVALID_ARGS')
  const ok =
    (p.id === undefined || typeof p.id === 'string') &&
    (p.protocol === undefined || PROTOCOLS.includes(p.protocol as Protocol)) &&
    typeof p.name === 'string' &&
    typeof p.host === 'string' &&
    typeof p.port === 'number' &&
    typeof p.username === 'string' &&
    (p.group === null || typeof p.group === 'string') &&
    AUTH.includes(p.auth) &&
    (p.keyPath === null || typeof p.keyPath === 'string') &&
    (p.secret === undefined || p.secret === null || typeof p.secret === 'string') &&
    (p.jumpHostId === undefined || p.jumpHostId === null || typeof p.jumpHostId === 'string') &&
    (p.forwards === undefined || Array.isArray(p.forwards)) &&
    (p.hotkey === undefined || p.hotkey === null || typeof p.hotkey === 'string') &&
    (p.x11 === undefined || typeof p.x11 === 'boolean') &&
    (p.agentForward === undefined || typeof p.agentForward === 'boolean') &&
    (p.systemSsh === undefined || typeof p.systemSsh === 'boolean') &&
    (p.tag === undefined || p.tag === null || typeof p.tag === 'string') &&
    (p.proxy === undefined || p.proxy === null || typeof p.proxy === 'object') &&
    (p.vault === undefined || p.vault === null || typeof p.vault === 'object') &&
    (p.elevate === undefined || p.elevate === null || isElevation(p.elevate)) &&
    (p.rootSecret === undefined || p.rootSecret === null || typeof p.rootSecret === 'string')
  if (!ok) throw new Error('INVALID_ARGS')
  return {
    id: p.id as string | undefined,
    protocol: p.protocol as Protocol | undefined,
    name: p.name as string,
    host: p.host as string,
    port: p.port as number,
    username: p.username as string,
    group: p.group as string | null,
    auth: p.auth as AuthKind,
    keyPath: p.keyPath as string | null,
    secret: p.secret as string | null | undefined,
    // Validated by the store (INVALID_HOST).
    jumpHostId: p.jumpHostId as string | null | undefined,
    forwards: p.forwards as HostInput['forwards'],
    hotkey: p.hotkey as string | null | undefined,
    x11: p.x11 as boolean | undefined,
    agentForward: p.agentForward as boolean | undefined,
    systemSsh: p.systemSsh as boolean | undefined,
    tag: p.tag as HostInput['tag'],
    // Checked by the store (isProxySpec).
    proxy: p.proxy as HostInput['proxy'],
    // Checked by the store.
    serial: p.serial as HostInput['serial'],
    // Checked by the store (isVaultRef).
    vault: p.vault as HostInput['vault'],
    elevate: p.elevate as HostInput['elevate'],
    rootSecret: p.rootSecret as string | null | undefined
  }
}

/** Where session logs go. */
export const logFolder = (s: Settings): string => s.logDir ?? defaultLogDir()

/** Deletes logs past the chosen retention (at start-up, hourly and after a change). */
export function pruneSessionLogs(s: Settings = loadSettings(app.getPath('userData'))): void {
  try {
    pruneLogs(logFolder(s), retentionMs(s.logRetention, s.logRetentionDays))
  } catch (err) {
    console.error('log cleanup failed', err)
  }
}

/** Documents\\Fuyplex logs. */
function defaultLogDir(): string {
  return path.join(app.getPath('documents'), 'Fuyplex logs')
}

/** Fuyplex's prompt for new local terminals, or null to keep the shell's own. */
/**
 * Starts the admin broker: this Fuyplex.exe through UAC (electron.exe and the app folder
 * in development). Tests run it without UAC through FUYPLEX_TEST_ADMIN_NO_UAC (1, or
 * decline to act as a No at the prompt).
 */
function adminLaunch(): ElevatedDeps {
  const hook = testHooksAllowed() ? process.env.FUYPLEX_TEST_ADMIN_NO_UAC : undefined
  // 'decline': answer as if No was pressed at the UAC prompt.
  if (hook === 'decline') return { launch: async () => ELEVATE_CANCELLED_EXIT }
  const noUac = hook === '1'
  return {
    launch: defaultLaunch(process.execPath, app.isPackaged ? [] : [app.getAppPath()], !noUac)
  }
}

function localPrompt(s: Settings): PromptSpec | null {
  const parts = promptParts(s)
  if (!parts) return null
  let user = 'user'
  try {
    user = os.userInfo().username
  } catch {
    /* no account name: keep the placeholder */
  }
  return { parts, colors: s.promptColors, fixed: { user, host: shortHost(os.hostname()) } }
}

/** A folder from the renderer: a bounded string, checked further by the session. */
function optionalDir(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string' || v.length === 0 || v.length > 4096 || v.includes('\0')) {
    throw new Error('INVALID_ARGS')
  }
  return v
}

/** Password managers (1Password, Bitwarden, KeePassXC); set by registerIpc. */
let managersRef: PasswordManagers | null = null

/** Fetches a host's password from its password manager, or explains why it cannot. */
function managerSecret(ref: VaultRef): () => Promise<string> {
  return () => {
    if (!managersRef) return Promise.reject(new Error('password managers are not ready'))
    return managersRef.fetch(ref)
  }
}

/**
 * rz / trz: files to send; sz / tsz: a folder to save in (dialogs of the terminal's window). Any
 * output of the server can start one, so the title names the server that asks.
 */
function transferPickers(server: string, windows: Windows): TransferUi {
  const owner = windows.current()
  const win = (): BrowserWindow | undefined => windows.get(owner) ?? windows.last() ?? undefined
  const open = async (o: Electron.OpenDialogOptions): Promise<string[] | null> => {
    const w = win()
    const r = w ? await dialog.showOpenDialog(w, o) : await dialog.showOpenDialog(o)
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths
  }
  return {
    chooseFiles: (dirs) =>
      open({
        title: `Send files to ${server} (the server asked)`,
        properties: dirs
          ? ['openFile', 'openDirectory', 'multiSelections']
          : ['openFile', 'multiSelections']
      }),
    chooseFolder: async () =>
      (
        await open({
          title: `Save the files from ${server} in`,
          defaultPath: app.getPath('downloads'),
          properties: ['openDirectory', 'createDirectory']
        })
      )?.[0] ?? null
  }
}

/** Login details of a saved SSH host; throws INVALID_ARGS / NOT_SSH. */
export function savedSshTarget(hosts: HostStore, hostId: string, hop = 0): SshTarget {
  const h = hosts.list().find((x) => x.id === hostId)
  if (!h) throw new Error('INVALID_ARGS')
  if (h.protocol !== 'ssh') throw new Error('NOT_SSH')
  const systemSsh = h.systemSsh || h.auth === 'kerberos'
  const settings = loadSettings(app.getPath('userData'))
  // Password managers switched off: nothing of theirs runs and the password is asked for.
  const secretFrom = h.vault && settings.passwordManagersEnabled ? managerSecret(h.vault) : null
  return {
    host: h.host,
    port: h.port,
    username: h.username,
    auth: h.auth,
    keyPath: h.keyPath,
    secret: h.vault ? null : hosts.getSecret(h.id),
    secretFrom,
    // Jump hosts may chain; a cycle stops after a few hops.
    jump: h.jumpHostId && hop < MAX_HOPS ? savedSshTarget(hosts, h.jumpHostId, hop + 1) : null,
    forwards: hop === 0 && settings.tunnelsEnabled ? h.forwards : [],
    proxy: h.proxy,
    x11: hop === 0 && h.x11 ? settings.x11Display : null,
    agent: resolveAgent(settings.sshAgent),
    // The final server only: a jump host never gets the agent; policy can forbid it.
    agentForward: hop === 0 && h.agentForward && !policy().disableAgentForwarding,
    // Kerberos (GSSAPI) logs in through Windows OpenSSH, which uses the Windows sign-in.
    systemSsh,
    elevate: hop === 0 && !systemSsh ? h.elevate : null,
    rootSecret:
      hop > 0 || systemSsh
        ? null
        : async (how) => {
            const saved = h.elevate === how ? hosts.getRootSecret(h.id) : null
            if (saved !== null) return saved
            // sudo asks for the login password; a key's passphrase is never sent to a server.
            if (how !== 'sudo' || h.auth !== 'password') return null
            return secretFrom ? secretFrom() : hosts.getSecret(h.id)
          }
  }
}

const MAX_HOPS = 4

/** Resolve a createSsh payload ({hostId} or {target}) to connection options. */
function sshTarget(
  p: Record<string, unknown>,
  hosts: HostStore
): Omit<SshOptions, 'cols' | 'rows'> {
  if (typeof p.hostId === 'string' && p.target === undefined) return savedSshTarget(hosts, p.hostId)
  if (typeof p.target === 'string' && p.hostId === undefined && p.target.length <= MAX_TARGET) {
    const t = parseTarget(p.target, localUsername())
    if (!t) throw new Error('INVALID_ARGS')
    return {
      ...t,
      auth: 'auto',
      keyPath: null,
      secret: null,
      agent: resolveAgent(loadSettings(app.getPath('userData')).sshAgent)
    }
  }
  throw new Error('INVALID_ARGS')
}

/**
 * Session log when logging is on. When it cannot be opened, or stops later, the
 * reason is shown in the terminal: an evidence log must never fail silently.
 */
function sessionLog(
  manager: SessionManager,
  label: string,
  size: { cols: number; rows: number }
): { log: SessionLog | null; notice: string | null; bind(id: string): void } {
  const s = loadSettings(app.getPath('userData'))
  let id: string | null = null
  const pending: string[] = []
  const report = (why: string): void => {
    const text = `session log stopped: ${why}`
    if (id) manager.notice(id, text)
    else pending.push(text)
  }
  const bind = (sid: string): void => {
    id = sid
    pending.splice(0).forEach((t) => manager.notice(sid, t))
  }
  // "Don't keep logs" records nothing, whatever the logging switch says.
  if (!s.sessionLogging || s.logRetention === 'none') return { log: null, notice: null, bind }
  try {
    const opts = {
      checksum: s.logChecksums,
      cast: s.castRecording ? size : null,
      redact: s.redactLogs
    }
    const log = openSessionLog(logFolder(s), label, report, opts)
    if (log.name) onLogOpened?.(log.name)
    return { log, notice: null, bind }
  } catch (err) {
    console.error('session log could not be opened', err)
    return {
      log: null,
      notice: `session log could not be started: ${(err as Error).message}`,
      bind
    }
  }
}

/** Set by registerIpc: records a new log against the active project. */
let onLogOpened: ((name: string) => void) | null = null

const MAX_NOTE = 500
let lastNotification = 0
const MAX_EXPORT = 64 * 1024 * 1024

export function registerIpc({
  manager,
  hosts,
  knownHosts,
  prompts,
  sftp,
  snippets,
  managers,
  windows,
  vault
}: {
  manager: SessionManager
  hosts: HostStore
  knownHosts: KnownHosts
  prompts: PromptBroker
  managers?: PasswordManagers
  sftp?: SftpManager
  snippets?: SnippetStore
  windows: Windows
  vault: Vault
}): SessionKeeper[] {
  // Hosts set to "Connect with Windows OpenSSH" (certificates, security keys).
  // Their helpers ship with the app (unpacked: ssh.exe cannot read inside app.asar).
  const helpers = path.join(
    app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : app.getAppPath(),
    'resources',
    'helpers'
  )
  const systemSsh = new SystemSshHosts(helpers, {
    knownHosts,
    prompts,
    pty: loadNodePty,
    // E2E runs never write to the user's own OpenSSH files.
    knownHostsFile: process.env.FUYPLEX_E2E
      ? path.join(app.getPath('userData'), 'openssh_known_hosts')
      : undefined
  })
  systemSshRef = systemSsh
  managersRef = managers ?? null
  if (managers)
    registerPasswordManagerIpc(ipcMain, {
      managers,
      agentKind: () => loadSettings(app.getPath('userData')).sshAgent,
      enabled: () => loadSettings(app.getPath('userData')).passwordManagersEnabled
    })
  if (snippets) {
    ipcMain.handle(IPC.snippetsList, () => snippets.list())
    ipcMain.handle(IPC.snippetsSave, (_e, p: unknown) => {
      if (
        !isObj(p) ||
        typeof p.name !== 'string' ||
        typeof p.command !== 'string' ||
        typeof p.run !== 'boolean' ||
        (p.id !== undefined && typeof p.id !== 'string') ||
        (p.bar !== undefined && typeof p.bar !== 'boolean') ||
        (p.macro !== undefined && typeof p.macro !== 'boolean')
      ) {
        throw new Error('INVALID_ARGS')
      }
      return snippets.save({
        id: p.id,
        name: p.name,
        command: p.command,
        run: p.run,
        bar: p.bar,
        macro: p.macro
      })
    })
    ipcMain.handle(IPC.snippetsRemove, (_e, p: unknown) => {
      if (!isObj(p) || typeof p.id !== 'string') throw new Error('INVALID_ARGS')
      snippets.remove(p.id)
    })
  }

  if (sftp) {
    registerSftpIpc({
      sftp,
      deps: { knownHosts, prompts, readFile: (f) => fs.readFileSync(f) },
      target: (id) => savedSshTarget(hosts, id),
      terminalSftp: (id) => manager.sftpOpener(id),
      systemSftp: (t) => systemSsh.openSftp(t),
      enabled: () => loadSettings(app.getPath('userData')).sftpEnabled
    })
  }

  ipcMain.on(IPC.notify, (e, p: unknown) => {
    if (!isObj(p) || typeof p.title !== 'string' || typeof p.body !== 'string') return
    if (!Notification.isSupported()) return
    // Global cap on top of the per-tab limit in the renderer.
    const now = Date.now()
    if (now - lastNotification < 1000) return
    lastNotification = now
    const n = new Notification({
      title: p.title.slice(0, MAX_NOTE) || 'Fuyplex',
      body: p.body.slice(0, MAX_NOTE)
    })
    n.on('click', () => {
      const win = BrowserWindow.fromWebContents(e.sender)
      if (win) {
        if (win.isMinimized()) win.restore()
        win.focus()
      }
    })
    n.show()
  })

  ipcMain.handle(IPC.saveOutput, async (e, p: unknown) => {
    if (!isObj(p) || typeof p.text !== 'string' || typeof p.name !== 'string') {
      throw new Error('INVALID_ARGS')
    }
    if (p.text.length > MAX_EXPORT) throw new Error('INVALID_ARGS')
    // Characters Windows forbids in file names, control characters included.
    // eslint-disable-next-line no-control-regex
    const safe = p.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 60) || 'output'
    const win = BrowserWindow.fromWebContents(e.sender)
    const csv = /\.csv$/i.test(safe)
    const opts: Electron.SaveDialogOptions = csv
      ? {
          title: 'Export the command timeline',
          defaultPath: path.join(app.getPath('documents'), safe),
          filters: [{ name: 'CSV', extensions: ['csv'] }]
        }
      : {
          title: 'Save terminal output',
          defaultPath: path.join(app.getPath('documents'), `${safe}.txt`),
          filters: [{ name: 'Text', extensions: ['txt', 'log'] }]
        }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return false
    fs.writeFileSync(r.filePath, p.text, 'utf8')
    return true
  })

  ipcMain.handle(IPC.rdpOpen, async (_e, p: unknown) => {
    if (!isObj(p) || typeof p.hostId !== 'string') throw new Error('INVALID_ARGS')
    const h = hosts.list().find((x) => x.id === p.hostId)
    if (!h) throw new Error('INVALID_ARGS')
    if (h.protocol !== 'rdp') throw new Error('NOT_RDP')
    if (process.platform !== 'win32') throw new Error('RDP_FAILED')
    // Security check first (a few X.224 packets, no credentials); a failure never blocks the session.
    const audit = loadSettings(app.getPath('userData')).sshAuditEnabled
      ? await Promise.race([
          auditRdp(h.host, h.port).catch(() => null),
          new Promise<null>((r) => setTimeout(() => r(null), 4000))
        ])
      : null
    await openRdp(
      {
        host: h.host,
        port: h.port,
        username: h.username,
        password:
          h.auth !== 'password'
            ? null
            : !h.vault
              ? hosts.getSecret(h.id)
              : loadSettings(app.getPath('userData')).passwordManagersEnabled
                ? await managerSecret(h.vault)()
                : null
      },
      rdpDeps()
    )
    return audit
  })

  ipcMain.handle(IPC.appVersion, () => app.getVersion())
  ipcMain.handle(IPC.settingsGet, () => loadSettings(app.getPath('userData')))
  ipcMain.handle(IPC.policyGet, () => policySummary())
  ipcMain.handle(IPC.shellsList, async () =>
    (await installedShells()).map((s) => ({
      id: s.id,
      value: s.value,
      label: s.label,
      group: s.group,
      elevate: canElevate(s)
    }))
  )
  // Saves are written in the order they came, also when one waits for the shell search.
  let saving: Promise<unknown> = Promise.resolve()
  ipcMain.handle(IPC.settingsSave, (_e, p: unknown) => {
    const s = parseSettingsInput(p)
    const mine = saving.then(() => saveSettings(s))
    saving = mine.catch(() => {})
    return mine
  })
  const saveSettings = async (s: Settings): Promise<Settings> => {
    if (s.shell !== null && !(await findShell(s.shell)) && !isKnownShell(s.shell, []))
      throw new Error('SHELL_NOT_FOUND')
    // The user's own choices are kept on disk; managed ones are forced on read.
    writeJsonAtomic(path.join(app.getPath('userData'), 'settings.json'), s)
    const eff = applyPolicy(s)
    pruneSessionLogs(eff)
    applyGlobalHotkey(eff, () => windows.last())
    applySwitches(eff)
    return eff
  }
  /** Switched off means off now, not at the next start; also for imported settings. */
  const applySwitches = (eff: Settings): void => {
    if (!eff.tunnelsEnabled) for (const t of listTunnels()) closeTunnel(t.id)
    if (!eff.passwordManagersEnabled) managers?.forget()
    if (!eff.listenerEnabled) listenerRef?.closeAll()
  }

  const logsDir = (): string => logFolder(loadSettings(app.getPath('userData')))
  ipcMain.handle(IPC.logsList, () => {
    const dir = logsDir()
    return { dir, logs: listLogs(dir) }
  })
  ipcMain.handle(IPC.logsRead, (_e, p: unknown) => {
    if (!isObj(p) || !isLogName(p.name)) throw new Error('INVALID_ARGS')
    try {
      return readLog(logsDir(), p.name)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error('FS_NOT_FOUND', { cause: err })
      }
      throw err
    }
  })
  ipcMain.handle(IPC.logsTrash, async (_e, p: unknown) => {
    if (!isObj(p) || !Array.isArray(p.names) || p.names.length > 5000) {
      throw new Error('INVALID_ARGS')
    }
    if (!p.names.every(isLogName)) throw new Error('INVALID_ARGS')
    const dir = logsDir()
    if ((p.names as string[]).some((n) => isLogOpen(path.join(dir, n)))) throw new Error('LOG_OPEN')
    for (const n of p.names as string[]) {
      await shell.trashItem(path.join(dir, n))
      for (const f of siblings(n)) {
        if (fs.existsSync(path.join(dir, f))) await shell.trashItem(path.join(dir, f))
      }
    }
  })
  const session = new SessionStore(path.join(app.getPath('userData'), 'session.json'))
  const workspaces = new WorkspaceStore(path.join(app.getPath('userData'), 'workspaces.json'))
  // Only the first window brings the last tabs back; further ones start fresh.
  ipcMain.handle(IPC.sessionLoad, (e) =>
    windows.primary() === e.sender.id ? session.load() : null
  )
  const keeper = new SessionKeeper(
    () => windows.primary(),
    (layout) => {
      try {
        session.save(layout)
      } catch (err) {
        console.error('session not saved', err)
      }
    }
  )
  ipcMain.on(IPC.sessionSave, (e, p: unknown) => keeper.save(e.sender.id, p))
  const history = new HistoryStore(path.join(app.getPath('userData'), 'session-history.bin'), vault)
  ipcMain.handle(IPC.historyLoad, (e) => (windows.primary() === e.sender.id ? history.load() : {}))
  const historyKeeper = new SessionKeeper(
    () => windows.primary(),
    (texts) => {
      try {
        history.save(texts)
      } catch (err) {
        console.error('terminal history not saved', err)
      }
    }
  )
  ipcMain.on(IPC.historySave, (e, p: unknown) => historyKeeper.save(e.sender.id, p))
  const projects = new ProjectStore(app.getPath('userData'))
  onLogOpened = (name) => projects.addLog(name)
  registerProjectIpc(projects, () => logFolder(loadSettings(app.getPath('userData'))))

  // Reverse-shell listener (Settings > Features). Pushes each caught shell to the window.
  const listener = new ListenerManager((c) => {
    windows.last()?.webContents.send(IPC.listenerConnection, c)
  })
  listenerRef = listener
  ipcMain.handle(IPC.listenerStart, async (_e, p: unknown) => {
    if (!isObj(p) || typeof p.port !== 'number' || typeof p.bind !== 'string')
      throw new Error('INVALID_ARGS')
    if (!loadSettings(app.getPath('userData')).listenerEnabled) throw new Error('INVALID_ARGS')
    await listener.start(p.port, p.bind, p.ask === true)
  })
  ipcMain.handle(IPC.listenerStop, (_e, p: unknown) => {
    if (isObj(p) && typeof p.port === 'number') listener.stop(p.port)
  })
  ipcMain.handle(IPC.listenerList, () => ({
    ...listener.list(),
    addresses: ListenerManager.addresses()
  }))
  ipcMain.handle(IPC.listenerReject, (_e, p: unknown) => {
    if (isObj(p) && typeof p.connId === 'string') listener.reject(p.connId)
  })
  ipcMain.handle(IPC.listenerAttach, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.connId !== 'string' || !isDim(p.cols) || !isDim(p.rows))
      throw new Error('INVALID_ARGS')
    if (manager.full) throw new Error('SESSION_LIMIT')
    const session = listener.take(p.connId, p.cols, p.rows)
    if (!session) throw new Error('NOT_READY')
    const sl = sessionLog(manager, 'listener', { cols: p.cols, rows: p.rows })
    const id = manager.add(session, sl.log, sl.notice)
    sl.bind(id)
    return { id }
  })
  // Docker / Podman containers and Kubernetes pods.
  const containersOn = (): boolean => loadSettings(app.getPath('userData')).containersEnabled
  ipcMain.handle(IPC.containersList, (_e, p: unknown) => {
    const ctx = isObj(p) && typeof p.context === 'string' ? p.context : null
    // Switched off: nothing is looked for and nothing is started.
    const tools = containersOn() ? findTools() : { docker: null, kubectl: null }
    // Ctrl+K asks for Docker alone: kubectl may reach a remote cluster and want a sign-in.
    if (isObj(p) && p.only === 'docker') tools.kubectl = null
    if (isObj(p) && p.only === 'k8s') tools.docker = null
    return listContainers(tools, realExec, ctx)
  })
  ipcMain.handle(IPC.createContainer, (_e, p: unknown) => {
    if (!isObj(p) || !isContainerTarget(p.target) || !isDim(p.cols) || !isDim(p.rows))
      throw new Error('INVALID_ARGS')
    if (!containersOn()) throw new Error('FEATURE_OFF')
    if (manager.full) throw new Error('SESSION_LIMIT')
    const target = p.target
    const tools = findTools()
    const mark = randomUUID()
    const { file, args } = execCommand(target, tools, { mark, startIn: optionalDir(p.startIn) })
    let session: Session
    try {
      session = createProgramSession({
        file,
        args,
        cols: p.cols,
        rows: p.rows,
        pty: loadNodePty(),
        cwd: os.homedir()
      })
    } catch (err) {
      console.error('container spawn failed', err)
      throw new Error('SPAWN_FAILED', { cause: err })
    }
    // For a split: it opens in the folder this shell is in.
    session.cwd = () => containerCwd(target, tools, mark, realExec)
    const sl = sessionLog(manager, containerTitle(target), { cols: p.cols, rows: p.rows })
    const id = manager.add(session, sl.log, sl.notice)
    sl.bind(id)
    return { id }
  })
  ipcMain.handle(IPC.listenerUpgrade, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.sessionId !== 'string' || !isDim(p.cols) || !isDim(p.rows))
      throw new Error('INVALID_ARGS')
    if (!loadSettings(app.getPath('userData')).listenerEnabled) throw new Error('FEATURE_OFF')
    if (!manager.has(p.sessionId)) throw new Error('NOT_READY')
    const { spawn, settle } = upgradeCommands(p.cols, p.rows)
    manager.write(p.sessionId, spawn + '\n')
    setTimeout(() => {
      if (manager.has(p.sessionId as string)) manager.write(p.sessionId as string, settle + '\n')
    }, 900)
  })
  // A line in the terminal when a connection leaves the active project's scope.
  scopeCheck = (id, host) => {
    const st = loadSettings(app.getPath('userData'))
    if (!st.projectModeEnabled || !st.scopeWarnings) return
    const pr = projects.active()
    if (pr && !inScope(host, pr.scope))
      manager.notice(id, `warning: ${host} is not in the scope of project "${pr.name}"`)
  }
  if (snippets)
    registerBackupIpc({
      hosts,
      snippets,
      workspaces,
      knownHosts,
      afterSettings: () => {
        const settings = loadSettings(app.getPath('userData'))
        pruneSessionLogs(settings)
        applySwitches(settings)
      },
      lastWindow: () => windows.last()
    })
  ipcMain.handle(IPC.workspacesList, () => workspaces.list())
  ipcMain.handle(IPC.editorsDetect, () => detectEditors())
  ipcMain.handle(IPC.serialPorts, () => listSerialPorts())
  ipcMain.handle(IPC.globalHotkeyStatus, () => globalHotkeyStatus())
  const sshDir = (): string => path.join(os.homedir(), '.ssh')
  ipcMain.handle(IPC.keysList, () => listKeys(sshDir()))
  ipcMain.handle(IPC.keysGenerate, (_e, p: unknown) => {
    if (!isObj(p) || !isKeyName(p.name) || !isKeyComment(p.comment)) throw new Error('INVALID_ARGS')
    const pass = p.passphrase
    if (pass !== null && (typeof pass !== 'string' || pass.length === 0 || pass.length > 1024)) {
      throw new Error('INVALID_ARGS')
    }
    return generateKey(sshDir(), { name: p.name, comment: p.comment, passphrase: pass })
  })
  ipcMain.handle(IPC.keysInstall, async (_e, p: unknown) => {
    if (!isObj(p) || typeof p.hostId !== 'string' || !isKeyName(p.name))
      throw new Error('INVALID_ARGS')
    const key = listKeys(sshDir()).find((k) => k.name === p.name)
    if (!key) throw new Error('INVALID_ARGS')
    const target = savedSshTarget(hosts, p.hostId)
    try {
      const result = await installKey(
        target,
        { knownHosts, prompts, readFile: (f) => fs.readFileSync(f) },
        key.publicKey
      )
      return { ok: true, result }
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : 'failed' }
    }
  })
  ipcMain.handle(IPC.pickEditor, async () => {
    const win = BrowserWindow.getFocusedWindow()
    const opts = {
      title: 'Choose an editor',
      properties: ['openFile' as const],
      filters: [{ name: 'Programs', extensions: ['exe', 'cmd', 'bat'] }]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
  })
  // A KeePassXC database (.kdbx) or its key file.
  ipcMain.handle(IPC.pickVaultFile, async (e, what: unknown) => {
    if (what !== 'database' && what !== 'keyFile') throw new Error('INVALID_ARGS')
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts = {
      properties: ['openFile' as const],
      defaultPath: os.homedir(),
      filters:
        what === 'database'
          ? [
              { name: 'KeePass database', extensions: ['kdbx'] },
              { name: 'All files', extensions: ['*'] }
            ]
          : [{ name: 'All files', extensions: ['*'] }]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
  })
  ipcMain.handle(IPC.workspacesSave, (_e, p: unknown) => {
    return workspaces.save(p)
  })
  ipcMain.handle(IPC.workspacesRemove, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.id !== 'string') throw new Error('INVALID_ARGS')
    workspaces.remove(p.id)
  })
  ipcMain.handle(IPC.logsVerify, (_e, p: unknown) => {
    if (!isObj(p) || !isLogName(p.name)) throw new Error('INVALID_ARGS')
    return verifyLog(logsDir(), p.name)
  })
  ipcMain.handle(IPC.logsReadCast, (_e, p: unknown) => {
    if (!isObj(p) || !isLogName(p.name)) throw new Error('INVALID_ARGS')
    return readCast(logsDir(), p.name)
  })
  ipcMain.on(IPC.logsOpenFolder, () => {
    const dir = logsDir()
    fs.mkdirSync(dir, { recursive: true })
    void shell.openPath(dir)
  })
  ipcMain.handle(IPC.keybindingsOpen, async () => {
    const f = path.join(app.getPath('userData'), 'keybindings.json')
    try {
      fs.writeFileSync(f, '{}\n', { flag: 'wx' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
    const failure = await shell.openPath(f)
    if (failure) console.error('openPath failed', failure)
  })
  ipcMain.handle(IPC.settingsOpenFile, async () => {
    const f = path.join(app.getPath('userData'), 'settings.json')
    try {
      // Not loadSettings: values set by a policy are not choices of the user.
      fs.writeFileSync(f, JSON.stringify(DEFAULT_SETTINGS, null, 2) + '\n', { flag: 'wx' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
    const failure = await shell.openPath(f)
    if (failure) throw new Error('OPEN_FAILED')
  })
  ipcMain.handle(IPC.keybindingsGet, () => loadKeybindings(app.getPath('userData')))
  ipcMain.handle(IPC.keybindingsSave, (_e, p: unknown) => {
    const merged = mergeBindings(parseKeybindingsDiff(p))
    writeJsonAtomic(path.join(app.getPath('userData'), 'keybindings.json'), diffBindings(merged))
    return merged
  })

  ipcMain.on(IPC.windowMinimize, (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
  ipcMain.on(IPC.windowMaximize, (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (w) w.isMaximized() ? w.unmaximize() : w.maximize()
  })
  ipcMain.on(IPC.windowClose, (e) => BrowserWindow.fromWebContents(e.sender)?.close())
  ipcMain.on(IPC.windowToggleFullscreen, (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (w) {
      w.setFullScreen(!w.isFullScreen())
    }
  })
  ipcMain.handle(
    IPC.windowGetFullscreen,
    (e) => BrowserWindow.fromWebContents(e.sender)?.isFullScreen() ?? false
  )

  ipcMain.on(IPC.openExternal, (_e, url: unknown) => {
    if (typeof url !== 'string' || url.length > 2048) return
    try {
      const u = new URL(url)
      if (u.protocol === 'http:' || u.protocol === 'https:') void shell.openExternal(u.href)
    } catch {
      /* invalid URL: ignore */
    }
  })

  ipcMain.handle(IPC.pickKeyFile, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts = {
      properties: ['openFile' as const],
      defaultPath: path.join(os.homedir(), '.ssh')
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
  })

  ipcMain.handle(IPC.hostsList, () => hosts.list())

  ipcMain.handle(IPC.hostsSave, (_e, p: unknown) => {
    const input = parseHostInput(p)
    return hosts.save(input)
  })

  ipcMain.handle(IPC.hostsRemove, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.id !== 'string') throw new Error('INVALID_ARGS')
    hosts.remove(p.id)
  })

  ipcMain.handle(IPC.hostsMove, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.id !== 'string' || !(p.group === null || typeof p.group === 'string'))
      throw new Error('INVALID_ARGS')
    return hosts.moveHost(p.id, p.group)
  })
  ipcMain.handle(IPC.groupsList, () => hosts.listGroups())
  ipcMain.handle(IPC.groupsAdd, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.name !== 'string') throw new Error('INVALID_ARGS')
    return hosts.addGroup(p.name)
  })
  ipcMain.handle(IPC.groupsRename, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.from !== 'string' || typeof p.to !== 'string')
      throw new Error('INVALID_ARGS')
    hosts.renameGroup(p.from, p.to)
  })
  ipcMain.handle(IPC.groupsRemove, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.name !== 'string') throw new Error('INVALID_ARGS')
    hosts.removeGroup(p.name)
  })

  /** After a wait: the window may be gone, and other terminals may have opened meanwhile. */
  const stillWanted = (): void => {
    if (!windows.get(windows.current())) throw new Error('CANCELLED')
    if (manager.full) throw new Error('SESSION_LIMIT')
  }

  ipcMain.handle(IPC.createLocal, async (_e, p: unknown) => {
    if (!isObj(p) || !isDim(p.cols) || !isDim(p.rows)) throw new Error('INVALID_ARGS')
    if (p.shell !== undefined && !isShellId(p.shell)) throw new Error('INVALID_ARGS')
    if (p.admin !== undefined && typeof p.admin !== 'boolean') throw new Error('INVALID_ARGS')
    if (p.below !== undefined && typeof p.below !== 'boolean') throw new Error('INVALID_ARGS')
    if (manager.full) throw new Error('SESSION_LIMIT')
    const settings = loadSettings(app.getPath('userData'))
    // A split passes the pane's folder; a fresh terminal uses the default start folder.
    const startIn =
      optionalDir(p.startIn) ??
      (settings.defaultStartDir !== '' ? settings.defaultStartDir : undefined)
    // A chosen terminal type must be installed; otherwise the default shell is used.
    let shell: string
    let profile: ShellInfo | undefined
    if (p.shell !== undefined) {
      profile = await findShell(p.shell)
      if (!profile) throw new Error('SHELL_NOT_FOUND')
      shell = profile.value
    } else {
      // The default terminal may be a detected type (a WSL distribution, a VS shell).
      profile = settings.shell ? await findShell(settings.shell) : undefined
      shell = profile?.value ?? resolveShell(settings.shell, which)
    }
    stillWanted()
    // Administrator: only a chosen shell that can pass through UAC (see canElevate).
    const admin = p.admin === true
    if (admin && (!profile || p.shell === undefined || !canElevate(profile)))
      throw new Error('ELEVATE_UNSUPPORTED')
    let session
    const promptKey = randomBytes(16).toString('hex')
    try {
      session = createPtySession({
        shell,
        key: promptKey,
        profile,
        cols: p.cols,
        rows: p.rows,
        startIn,
        prompt: localPrompt(settings),
        noTelemetry: settings.shellTelemetryOff,
        noCase: settings.caseInsensitiveCd,
        fileColours: settings.listingColors,
        admin: admin ? adminLaunch() : undefined,
        below: p.below === true
      })
    } catch (err) {
      console.error('pty spawn failed', err)
      throw new Error('SPAWN_FAILED', { cause: err })
    }
    const named =
      admin || (profile && (profile.args || profile.env || profile.prelude || profile.kind))
    const label = admin ? `${profile!.label} (Admin)` : named ? profile!.label : shell
    const sl = sessionLog(manager, named ? label : path.basename(shell), {
      cols: p.cols,
      rows: p.rows
    })
    const id = manager.add(session, sl.log, sl.notice)
    sl.bind(id)
    // A profile (a WSL distribution, a VS shell) is named by its label, not its program.
    return { id, shell: label, promptKey }
  })

  ipcMain.handle(IPC.sessionLatency, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.id !== 'string') throw new Error('INVALID_ARGS')
    return manager.latency(p.id)
  })
  ipcMain.handle(IPC.tunnelsList, () => listTunnels())
  ipcMain.handle(IPC.tunnelsClose, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.id !== 'string') throw new Error('INVALID_ARGS')
    return closeTunnel(p.id)
  })
  ipcMain.handle(IPC.sessionCwd, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.id !== 'string') throw new Error('INVALID_ARGS')
    return manager.cwd(p.id)
  })
  ipcMain.handle(IPC.revealPath, async (_e, p: unknown) => {
    if (
      !isObj(p) ||
      typeof p.id !== 'string' ||
      typeof p.path !== 'string' ||
      (p.cwd !== null && typeof p.cwd !== 'string')
    )
      throw new Error('INVALID_ARGS')
    const file = await manager.fileOf(p.id, p.path, p.cwd)
    // Shown in its folder, never opened: the path came from a program's output.
    if (file) shell.showItemInFolder(file)
    return file !== null
  })

  ipcMain.handle(IPC.createSsh, async (_e, p: unknown) => {
    if (!isObj(p) || !isDim(p.cols) || !isDim(p.rows)) throw new Error('INVALID_ARGS')
    // Telnet and serial hosts open as terminals the same way.
    const saved =
      typeof p.hostId === 'string' ? hosts.list().find((h) => h.id === p.hostId) : undefined
    if (saved?.protocol === 'telnet' && policy().disableTelnet) throw new Error('POLICY_BLOCKED')
    if (saved && (saved.protocol === 'telnet' || saved.protocol === 'serial')) {
      if (manager.full) throw new Error('SESSION_LIMIT')
      let session
      try {
        session =
          saved.protocol === 'telnet'
            ? createTelnetSession({
                host: saved.host,
                port: saved.port,
                cols: p.cols,
                rows: p.rows
              })
            : createSerialSession(saved.host, saved.serial ?? DEFAULT_SERIAL)
      } catch (err) {
        console.error('session start failed', err)
        throw new Error('SPAWN_FAILED', { cause: err })
      }
      const label = saved.protocol === 'telnet' ? `telnet_${saved.host}_${saved.port}` : saved.host
      const sl = sessionLog(manager, label, { cols: p.cols, rows: p.rows })
      const id = manager.add(session, sl.log, sl.notice)
      sl.bind(id)
      if (saved.protocol === 'telnet') scopeCheck?.(id, saved.host)
      return { id }
    }
    const target = sshTarget(p, hosts)
    const startIn = optionalDir(p.startIn)
    if (manager.full) throw new Error('SESSION_LIMIT')
    const cfg = loadSettings(app.getPath('userData'))
    const audit = cfg.sshAuditEnabled
    const auditTips = cfg.sshAuditTips
    // A reconnect goes on below the terminal's earlier output.
    const clean = !cfg.cleanLogin ? null : p.again === true ? ('keep' as const) : ('clear' as const)
    const transfer = cfg.terminalFileTransfer
      ? transferPickers(`${target.username}@${target.host}`, windows)
      : null
    // A split of another pane opens in its folder and leaves the tunnels to the first one.
    const opts =
      startIn !== undefined || typeof p.from === 'string'
        ? {
            ...target,
            forwards: [],
            startIn,
            cols: p.cols,
            rows: p.rows,
            audit,
            auditTips,
            clean,
            transfer
          }
        : { ...target, cols: p.cols, rows: p.rows, audit, auditTips, clean, transfer }
    // With the address: a host edited since then is not the one the pane is connected to.
    const origin =
      typeof p.hostId === 'string'
        ? `host:${p.hostId}:${target.username}@${target.host}:${target.port}`
        : `target:${p.target}`
    // A split shares the connection of the pane it came from, and stays root when that one is.
    const shared =
      typeof p.from === 'string'
        ? manager.split(p.from, origin, { cols: p.cols, rows: p.rows }, startIn)
        : null
    const session =
      shared ??
      (target.systemSsh
        ? await systemSsh.terminal(opts, { cols: opts.cols, rows: opts.rows, startIn })
        : createSshSession(opts, { knownHosts, prompts, readFile: (f) => fs.readFileSync(f) }))
    try {
      stillWanted()
    } catch (err) {
      session.close()
      throw err
    }
    const sl = sessionLog(manager, `${target.username}@${target.host}:${target.port}`, {
      cols: p.cols as number,
      rows: p.rows as number
    })
    const id = manager.add(session, sl.log, sl.notice, origin)
    sl.bind(id)
    scopeCheck?.(id, target.host)
    return { id }
  })

  ipcMain.handle(IPC.promptHostKeyAnswer, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.requestId !== 'string') return
    prompts.answer(p.requestId, 'hostKey', p.accept)
  })

  ipcMain.handle(IPC.promptAuthAnswer, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.requestId !== 'string') return
    prompts.answer(p.requestId, 'auth', p.value)
  })

  ipcMain.on(IPC.write, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.id !== 'string' || !manager.has(p.id)) return
    if (typeof p.data !== 'string' || p.data.length > MAX_DATA) return
    manager.write(p.id, p.data)
  })

  ipcMain.on(IPC.resize, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.id !== 'string' || !manager.has(p.id)) return
    if (!isDim(p.cols) || !isDim(p.rows)) return
    manager.resize(p.id, p.cols, p.rows)
  })

  ipcMain.on(IPC.shown, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.id !== 'string' || !Number.isSafeInteger(p.count)) return
    manager.shown(p.id, p.count as number)
  })

  ipcMain.on(IPC.close, (_e, p: unknown) => {
    if (!isObj(p) || typeof p.id !== 'string' || !manager.has(p.id)) return
    manager.close(p.id)
  })
  return [keeper, historyKeeper]
}
