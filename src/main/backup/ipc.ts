import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { IPC } from '../../shared/ipc'
import {
  BACKUP_SECTIONS,
  EXPORT_FORMATS,
  isSection,
  type BackupSection,
  type ExportRequest,
  type ImportRequest,
  type ImportResult
} from '../../shared/backup'
import { systemTool } from '../programPath'
import { loadKeybindings, loadSettings } from '../store/settings'
import { writeJsonAtomic } from '../store/jsonFile'
import { installedShells, isImportableShell } from '../sessions/pty'
import { applyGlobalHotkey } from '../globalHotkey'
import type { HostStore } from '../store/hosts'
import type { SnippetStore } from '../store/snippets'
import type { WorkspaceStore } from '../store/layouts'
import type { KnownHosts } from '../store/knownHosts'
import { MAX_BUNDLE, buildBundle, parseBundle, toCsv, toSshConfig } from './bundle'
import {
  parseCsv,
  parseMobaXterm,
  parseRegFile,
  parseRegQuery,
  parseSshConfig,
  puttyHosts,
  type Foreign
} from './foreign'
import {
  applyImport,
  backupBeforeImport,
  mergeKeybindings,
  mergeSettings,
  preview,
  type Pending
} from './apply'
import { MIN_PASSPHRASE, unseal } from './seal'
import { toPortable } from './portable'
import { CloudError, findCloudCli, isCloudRequest, readCloud, realCloudExec } from './cloud'
import {
  isWindowsTerminal,
  looksLikeAnsible,
  parseAnsibleIni,
  parseFileZilla,
  parseJsonc,
  parseMremoteng,
  parseRdpFile,
  parseWinScpIni,
  parseWindowsTerminal,
  toAnsibleIni,
  toPuttyReg,
  toWindowsTerminal
} from './formats'
import { loadSync, saveSync, syncFile, syncInfo, touchSync } from './sync'

interface Deps {
  hosts: HostStore
  snippets: SnippetStore
  workspaces: WorkspaceStore
  knownHosts: KnownHosts
  /** Runs after settings were written (log pruning, global hotkey). */
  afterSettings(): void
  lastWindow(): BrowserWindow | null
}

const isObj = (p: unknown): p is Record<string, unknown> => typeof p === 'object' && p !== null

/** Documents, or home when Windows cannot say where it is (redirected folders). */
function docs(): string {
  try {
    return app.getPath('documents')
  } catch {
    return os.homedir()
  }
}

function localUser(): string {
  try {
    return os.userInfo().username
  } catch {
    return process.env.USERNAME ?? 'user'
  }
}

/**
 * Windows Terminal's folder for profiles other programs add (created when needed), or
 * null when Windows Terminal is not installed.
 */
function wtFragments(): string | null {
  const local = process.env.LOCALAPPDATA
  if (!local || !fs.existsSync(path.join(local, 'Microsoft', 'Windows Terminal'))) return null
  const dir = path.join(local, 'Microsoft', 'Windows Terminal', 'Fragments', 'Fuyplex')
  try {
    fs.mkdirSync(dir, { recursive: true })
    return dir
  } catch {
    return null
  }
}

/** Text of a file in UTF-8 or UTF-16 (regedit writes UTF-16 LE with a BOM). */
function readText(f: string): string {
  const st = fs.statSync(f)
  if (st.size > MAX_BUNDLE) throw new Error('TOO_LARGE')
  const b = fs.readFileSync(f)
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le')
  return b.toString('utf8').replace(/^\ufeff/, '')
}

/** Picks the reader from the file's content, then its extension. */
function readAny(f: string, text: string, home: string): Pending {
  const ext = path.extname(f).toLowerCase()
  const t = text.trimStart()
  if (t.startsWith('{')) {
    let json: unknown = null
    try {
      json = parseJsonc(text)
    } catch {
      /* not JSON with comments either: the backup reader says what is wrong */
    }
    if (isWindowsTerminal(json)) return fromForeign(parseWindowsTerminal(json))
    const { bundle, dropped } = parseBundle(text)
    const warnings = dropped
      ? [`${dropped} entr${dropped === 1 ? 'y was' : 'ies were'} damaged or not valid and skipped`]
      : []
    return { kind: 'Fuyplex backup', bundle, warnings }
  }
  let foreign: Foreign
  if (t.startsWith('Windows Registry Editor') || t.startsWith('REGEDIT4') || ext === '.reg')
    foreign = puttyHosts(parseRegFile(text))
  else if (ext === '.mxtsessions' || /^\[Bookmarks(_\d+)?\]/m.test(text))
    foreign = parseMobaXterm(text)
  else if (ext === '.rdp' || /^full address:s:/im.test(text)) foreign = parseRdpFile(text, f)
  else if (/<(?:mrng:)?Connections\b/.test(text)) foreign = parseMremoteng(text)
  else if (/<FileZilla3\b|<Servers>/.test(text)) foreign = parseFileZilla(text)
  else if (/^\[Sessions\\/m.test(text)) foreign = parseWinScpIni(text)
  else if (ext === '.csv') foreign = parseCsv(text)
  else if (looksLikeAnsible(text)) foreign = parseAnsibleIni(text)
  else foreign = parseSshConfig(text, home, localUser())
  return fromForeign(foreign)
}

function fromForeign(foreign: Foreign): Pending {
  return {
    kind: foreign.kind,
    bundle: { format: 'fuyplex-backup', version: 1, created: '', app: '', hosts: foreign.hosts },
    warnings: foreign.warnings
  }
}

function regQuery(): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      systemTool('reg.exe'),
      ['query', 'HKCU\\Software\\SimonTatham\\PuTTY\\Sessions', '/s'],
      { windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (err, out) => resolve(err ? '' : out)
    )
  })
}

export function registerBackupIpc(d: Deps): void {
  const home = os.homedir()
  const userData = (): string => app.getPath('userData')
  /** Files read but not imported yet; dropped after 10 minutes. */
  const pending = new Map<string, { p: Pending; at: number }>()
  const keep = (p: Pending): string => {
    const now = Date.now()
    for (const [k, v] of pending) if (now - v.at > 10 * 60_000) pending.delete(k)
    const token = crypto.randomUUID()
    pending.set(token, { p, at: now })
    return token
  }
  /** Reads from the sync folder: importing one marks the folder as loaded on this PC. */
  const fromSync = new WeakSet<Pending>()
  const win = (e: Electron.IpcMainInvokeEvent): BrowserWindow | null =>
    BrowserWindow.fromWebContents(e.sender)

  ipcMain.handle(IPC.backupExport, async (e, p: unknown) => {
    if (!isObj(p)) throw new Error('INVALID_ARGS')
    const r = p as unknown as ExportRequest
    if (!EXPORT_FORMATS.includes(r.format)) throw new Error('INVALID_ARGS')
    const sections: BackupSection[] =
      r.format === 'fuyplex'
        ? Array.isArray(r.sections)
          ? r.sections.filter(isSection)
          : []
        : ['hosts']
    if (sections.length === 0) throw new Error('INVALID_ARGS')
    const pass = r.format === 'fuyplex' && typeof r.passphrase === 'string' ? r.passphrase : null
    if (pass !== null && (pass.length < MIN_PASSPHRASE || pass.length > 1024))
      throw new Error('WEAK_PASSPHRASE')
    const day = new Date().toISOString().slice(0, 10)
    const opts: Record<ExportRequest['format'], Electron.SaveDialogOptions> = {
      fuyplex: {
        title: 'Export Fuyplex backup',
        defaultPath: path.join(docs(), `Fuyplex-backup-${day}.fuyplex`),
        filters: [{ name: 'Fuyplex backup', extensions: ['fuyplex'] }]
      },
      sshConfig: {
        title: 'Export hosts as an OpenSSH config',
        defaultPath: path.join(docs(), 'Fuyplex-ssh-config'),
        filters: [{ name: 'OpenSSH config', extensions: ['*'] }]
      },
      csv: {
        title: 'Export hosts as CSV',
        defaultPath: path.join(docs(), `Fuyplex-hosts-${day}.csv`),
        filters: [{ name: 'CSV', extensions: ['csv'] }]
      },
      putty: {
        title: 'Export hosts as PuTTY sessions',
        defaultPath: path.join(docs(), `Fuyplex-PuTTY-sessions-${day}.reg`),
        filters: [{ name: 'Registry file', extensions: ['reg'] }]
      },
      ansible: {
        title: 'Export hosts as an Ansible inventory',
        defaultPath: path.join(docs(), 'fuyplex-inventory.ini'),
        filters: [{ name: 'Ansible inventory', extensions: ['ini'] }]
      },
      windowsTerminal: {
        title: 'Export hosts as Windows Terminal profiles',
        defaultPath: path.join(wtFragments() ?? docs(), 'Fuyplex-hosts.json'),
        filters: [{ name: 'Windows Terminal fragment', extensions: ['json'] }]
      }
    }
    const toSync = r.format === 'fuyplex' && r.toSync === true
    const sync = loadSync(userData())
    if (toSync && !sync.folder) throw new Error('NO_SYNC_FOLDER')
    const w = win(e)
    const res = toSync
      ? { canceled: false, filePath: syncFile(sync.folder!) }
      : w
        ? await dialog.showSaveDialog(w, opts[r.format])
        : await dialog.showSaveDialog(opts[r.format])
    if (res.canceled || !res.filePath) return false
    const hosts = d.hosts.list()
    let text: string
    if (r.format === 'fuyplex') {
      const b = buildBundle(
        {
          hosts,
          groups: d.hosts.listGroups(),
          secret: (id) => d.hosts.getSecret(id),
          rootSecret: (id) => d.hosts.getRootSecret(id),
          settings: loadSettings(userData()),
          keybindings: loadKeybindings(userData()),
          snippets: d.snippets.list(),
          workspaces: d.workspaces.list(),
          knownHosts: d.knownHosts.list()
        },
        { sections, passphrase: pass, home, app: app.getVersion(), now: new Date() }
      )
      text = JSON.stringify(b, null, 2) + '\n'
    } else {
      const ph = hosts.map((h) => toPortable(h, home))
      text =
        r.format === 'csv'
          ? toCsv(ph)
          : r.format === 'putty'
            ? toPuttyReg(ph).text
            : r.format === 'ansible'
              ? toAnsibleIni(ph, new Date())
              : r.format === 'windowsTerminal'
                ? toWindowsTerminal(ph)
                : toSshConfig(ph, new Date())
    }
    const tmp = res.filePath + '.tmp'
    // regedit reads "Version 5.00" files as UTF-16 LE with a byte order mark.
    if (r.format === 'putty')
      fs.writeFileSync(
        tmp,
        Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]),
        {
          mode: 0o600
        }
      )
    else fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmp, res.filePath)
    if (toSync) touchSync(userData(), sync, new Date())
    return true
  })

  ipcMain.handle(IPC.syncInfo, () => syncInfo(loadSync(userData())))
  ipcMain.handle(IPC.syncChoose, async (e) => {
    const opts: Electron.OpenDialogOptions = {
      title: 'Sync folder (OneDrive, Dropbox, Syncthing, a share or a USB stick)',
      defaultPath: loadSync(userData()).folder ?? home,
      properties: ['openDirectory', 'createDirectory']
    }
    const w = win(e)
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    const cur = loadSync(userData())
    // The same folder again keeps when this PC last synced it.
    const next = {
      folder: r.filePaths[0],
      lastSync: cur.folder === r.filePaths[0] ? cur.lastSync : null
    }
    saveSync(userData(), next)
    return syncInfo(next)
  })
  ipcMain.handle(IPC.syncForget, () => {
    const next = { folder: null, lastSync: null }
    saveSync(userData(), next)
    return syncInfo(next)
  })

  ipcMain.handle(IPC.backupRead, async (e, p: unknown) => {
    if (!isObj(p)) throw new Error('INVALID_ARGS')
    let pend: Pending
    if (p.source === 'putty') {
      const f = puttyHosts(parseRegQuery(await regQuery()))
      if (f.hosts.length === 0) throw new Error('NOTHING_FOUND')
      pend = {
        kind: f.kind,
        bundle: { format: 'fuyplex-backup', version: 1, created: '', app: '', hosts: f.hosts },
        warnings: f.warnings
      }
    } else if (p.source === 'sshConfig') {
      const f = path.join(home, '.ssh', 'config')
      if (!fs.existsSync(f)) throw new Error('NOTHING_FOUND')
      pend = readAny(f, readText(f), home)
      pend.kind = 'OpenSSH config'
    } else if (p.source === 'cloud') {
      if (!isCloudRequest(p.cloud)) throw new Error('INVALID_ARGS')
      let f: Foreign
      try {
        f = await readCloud(p.cloud, {
          find: (pr) => findCloudCli(pr),
          exec: realCloudExec,
          // An EC2 key pair named like a key file in ~/.ssh logs in with it.
          keyIn: (name) => {
            if (!/^[\w.@+-]{1,100}$/.test(name) || /^\.+$/.test(name)) return null
            for (const f of [`${name}.pem`, name, `${name}.key`]) {
              const k = path.join(home, '.ssh', f)
              if (fs.existsSync(k)) return k
            }
            return null
          }
        })
      } catch (err) {
        // The message is for the user (sign in, install, region).
        if (err instanceof CloudError) throw new Error(`CLOUD:${err.message}`, { cause: err })
        throw err
      }
      if (f.hosts.length === 0) throw new Error(`CLOUD:No running servers were found in ${f.kind}.`)
      pend = fromForeign(f)
    } else if (p.source === 'sync') {
      const s = loadSync(userData())
      if (!s.folder) throw new Error('NO_SYNC_FOLDER')
      const f = syncFile(s.folder)
      if (!fs.existsSync(f)) throw new Error('NOTHING_FOUND')
      pend = readAny(f, readText(f), home)
      pend.kind = 'Sync folder'
      fromSync.add(pend)
    } else if (p.source === 'file') {
      const opts: Electron.OpenDialogOptions = {
        title: 'Import hosts and settings',
        defaultPath: docs(),
        properties: ['openFile'],
        filters: [
          {
            name: 'Fuyplex backup, OpenSSH config, PuTTY, MobaXterm, mRemoteNG, WinSCP, FileZilla, Remote Desktop, Ansible, Windows Terminal, CSV',
            extensions: [
              'fuyplex',
              'json',
              'reg',
              'mxtsessions',
              'xml',
              'rdp',
              'ini',
              'csv',
              'conf',
              'config',
              'txt',
              '*'
            ]
          }
        ]
      }
      const w = win(e)
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return null
      pend = readAny(r.filePaths[0], readText(r.filePaths[0]), home)
    } else throw new Error('INVALID_ARGS')
    const b = pend.bundle
    if (!b.hosts?.length && !BACKUP_SECTIONS.some((s) => s !== 'hosts' && b[s] !== undefined))
      throw new Error('NOTHING_FOUND')
    return preview(keep(pend), pend, d.hosts.list(), { home, exists: (f) => fs.existsSync(f) })
  })

  ipcMain.handle(IPC.backupApply, async (_e, p: unknown): Promise<ImportResult> => {
    if (!isObj(p) || typeof p.token !== 'string') throw new Error('INVALID_ARGS')
    // Looked up first: from here to the end nothing else may run in between.
    const shells = await installedShells(true)
    const r = p as unknown as ImportRequest
    const entry = pending.get(r.token)
    if (!entry) throw new Error('IMPORT_EXPIRED')
    if (r.duplicates !== 'update' && r.duplicates !== 'skip') throw new Error('INVALID_ARGS')
    const sections = Array.isArray(r.sections) ? r.sections.filter(isSection) : []
    const pass = typeof r.passphrase === 'string' && r.passphrase !== '' ? r.passphrase : null
    const req: ImportRequest = {
      token: r.token,
      sections,
      duplicates: r.duplicates,
      passphrase: pass,
      // The sync folder is written by the user's own PCs.
      keepVault: r.keepVault === true || fromSync.has(entry.p)
    }
    // A wrong passphrase must fail before anything is written.
    if (pass !== null && entry.p.bundle.secrets && sections.includes('hosts')) {
      unseal(entry.p.bundle.secrets, pass)
    }
    const backupDir = backupBeforeImport(userData(), new Date())
    const out = applyImport(entry.p, req, {
      hosts: d.hosts,
      snippets: d.snippets,
      workspaces: d.workspaces,
      knownHosts: d.knownHosts,
      home,
      localUser: localUser(),
      exists: (f) => fs.existsSync(f),
      settings: (imported, warn) => {
        const cur = loadSettings(userData())
        const next = mergeSettings(
          cur,
          imported,
          {
            shell: (s) => isImportableShell(s, cur.shell, shells),
            file: (f) => fs.existsSync(f)
          },
          warn
        )
        if (JSON.stringify(next) === JSON.stringify(cur)) return false
        writeJsonAtomic(path.join(userData(), 'settings.json'), next)
        applyGlobalHotkey(next, d.lastWindow)
        d.afterSettings()
        return true
      },
      keybindings: (imported, warn) => {
        const cur = loadKeybindings(userData())
        const next = mergeKeybindings(cur, imported, warn)
        if (JSON.stringify(next) === JSON.stringify(cur)) return false
        writeJsonAtomic(path.join(userData(), 'keybindings.json'), next)
        return true
      }
    })
    pending.delete(r.token)
    if (fromSync.has(entry.p)) touchSync(userData(), loadSync(userData()), new Date())
    return { ...out, backupDir }
  })
}
