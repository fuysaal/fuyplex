import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { app, BrowserWindow, dialog, ipcMain, net, shell } from 'electron'
import { systemTool } from '../programPath'
import { policy } from '../policy'
import { IPC } from '../../shared/ipc'
import {
  UPDATE_FEED,
  checkResult,
  compareVersions,
  feedUrl,
  parseVersion,
  sha256FromFile,
  sha512FromLatestYml,
  versionFromFileName,
  type UpdateCandidate,
  type UpdateCheck,
  type UpdateFeed
} from '../../shared/update'

const CHECK_TIMEOUT_MS = 10_000
const MAX_FEED_BYTES = 256 * 1024
/** Download page of the last check: the renderer never sends a URL back. */
let lastPage: string | null = null

/**
 * One request to the update server, when the user presses the button. Electron's
 * network stack is used, so the system proxy applies. Only the app name and version
 * are sent (User-Agent); nothing is downloaded or installed.
 */
export async function checkForUpdate(
  feed: UpdateFeed | null = UPDATE_FEED,
  fetchFn: typeof net.fetch = (u, o) => net.fetch(u, o)
): Promise<UpdateCheck> {
  if (policy().disableUpdateCheck) return { state: 'disabled' }
  if (!feed) return { state: 'unconfigured' }
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), CHECK_TIMEOUT_MS)
  try {
    const res = await fetchFn(feedUrl(feed), {
      signal: stop.signal,
      headers: {
        'User-Agent': `Fuyplex/${app.getVersion()}`,
        Accept: feed.kind === 'github' ? 'application/vnd.github+json' : 'application/json'
      }
    })
    if (!res.ok) return { state: 'failed', reason: `the update server answered ${res.status}` }
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > MAX_FEED_BYTES)
      return { state: 'failed', reason: 'the update server sent too much' }
    let body: unknown
    try {
      body = JSON.parse(buf.toString('utf8'))
    } catch {
      return { state: 'failed', reason: 'the update server sent something unexpected' }
    }
    const r = checkResult(feed, body, app.getVersion())
    lastPage = r.state === 'newer' || r.state === 'current' ? r.url : null
    return r
  } catch {
    return {
      state: 'failed',
      reason: stop.signal.aborted
        ? 'the update server did not answer in time'
        : 'the update server could not be reached (offline, or blocked by a proxy or firewall)'
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Local-file updates. Fuyplex never downloads anything: the user picks an installer they
 * got themselves (or one dropped in Downloads / Desktop), Fuyplex checks it, copies it to
 * a private folder, re-checks the copy and only then runs it.
 */

const MAX_INSTALLER = 400 * 1024 * 1024
const MIN_INSTALLER = 1024 * 1024

interface PeInfo {
  product: string
  version: string
  signature: string
  signer: string | null
}

interface Staged {
  file: string
  sha256: string
  version: string
}

const staged = new Map<string, Staged>()

function hashFile(file: string, algo: 'sha256' | 'sha512'): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(algo)
    fs.createReadStream(file)
      .on('error', reject)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest(algo === 'sha256' ? 'hex' : 'base64')))
  })
}

/** PowerShell reads version info and the Authenticode signature; the path goes in an env var, never in the script. */
function peInfo(file: string): Promise<PeInfo> {
  const script = [
    '$ErrorActionPreference="Stop"',
    '$p=$env:FUYPLEX_UPDATE_FILE',
    '$v=(Get-Item -LiteralPath $p).VersionInfo',
    '$s=Get-AuthenticodeSignature -LiteralPath $p',
    '[pscustomobject]@{product=[string]$v.ProductName;version=[string]$v.ProductVersion;' +
      'signature=[string]$s.Status;signer=if($s.SignerCertificate){[string]$s.SignerCertificate.Subject}else{$null}}' +
      ' | ConvertTo-Json -Compress'
  ].join(';')
  // Started from PowerShell 7, its module folders are inherited, and Windows PowerShell then
  // fails to load Get-AuthenticodeSignature. Without the variable it uses its own folders.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'psmodulepath')
  )
  return new Promise((resolve, reject) => {
    execFile(
      systemTool('powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { env: { ...env, FUYPLEX_UPDATE_FILE: file }, windowsHide: true, timeout: 30_000 },
      (err, out) => {
        if (err) return reject(new Error('INSPECT_FAILED'))
        try {
          const j = JSON.parse(out.trim()) as Partial<PeInfo>
          resolve({
            product: String(j.product ?? ''),
            version: String(j.version ?? ''),
            signature: String(j.signature ?? 'Unknown'),
            signer: j.signer ? String(j.signer) : null
          })
        } catch {
          reject(new Error('INSPECT_FAILED'))
        }
      }
    )
  })
}

let selfSigner: Promise<string | null> | null = null
/** Signer of the running Fuyplex.exe (null when unsigned, as in development). */
function runningSigner(): Promise<string | null> {
  selfSigner ??= app.isPackaged
    ? peInfo(process.execPath).then(
        (i) => (i.signature === 'Valid' ? i.signer : null),
        () => null
      )
    : Promise.resolve(null)
  return selfSigner
}

async function publishedChecksum(file: string): Promise<{ source: string; ok: boolean } | null> {
  const dir = path.dirname(file)
  const name = path.basename(file)
  const side = file + '.sha256'
  if (fs.existsSync(side)) {
    const want = sha256FromFile(fs.readFileSync(side, 'utf8').slice(0, 4096))
    if (want) return { source: path.basename(side), ok: want === (await hashFile(file, 'sha256')) }
  }
  const yml = path.join(dir, 'latest.yml')
  if (fs.existsSync(yml) && fs.statSync(yml).size < 64 * 1024) {
    const want = sha512FromLatestYml(fs.readFileSync(yml, 'utf8'), name)
    if (want) return { source: 'latest.yml', ok: want === (await hashFile(file, 'sha512')) }
  }
  return null
}

export async function inspectInstaller(file: string): Promise<UpdateCandidate> {
  const current = app.getVersion()
  const fileName = path.basename(file)
  const st = fs.lstatSync(file)
  const blockers: string[] = []
  if (!st.isFile()) throw new Error('NOT_A_FILE')
  if (st.size < MIN_INSTALLER || st.size > MAX_INSTALLER)
    blockers.push('Not a Fuyplex installer (size).')
  const nameVersion = versionFromFileName(fileName)
  if (!nameVersion) blockers.push('The file name is not Fuyplex-<version>-setup.exe.')
  const pe = await peInfo(file)
  if (pe.product !== 'Fuyplex') blockers.push('The file does not say it is Fuyplex.')
  const version = parseVersion(pe.version) ? pe.version : (nameVersion ?? '')
  if (!parseVersion(version)) blockers.push('The installer has no readable version.')
  if (nameVersion && parseVersion(pe.version) && compareVersions(nameVersion, pe.version) !== 0)
    blockers.push('The file name and the installer disagree about the version.')
  if (pe.signature === 'HashMismatch' || pe.signature === 'NotTrusted')
    blockers.push(`The digital signature is broken (${pe.signature}).`)
  const mine = await runningSigner()
  const signerChanged = mine !== null && pe.signer !== mine
  if (signerChanged) blockers.push('Signed by a different publisher than this Fuyplex.')
  const checksum = await publishedChecksum(file)
  if (checksum && !checksum.ok) blockers.push(`Checksum does not match ${checksum.source}.`)
  const order = parseVersion(version) ? compareVersions(version, current) : -1
  const sha256 = await hashFile(file, 'sha256')
  const token = crypto.randomUUID()
  staged.set(token, { file, sha256, version })
  return {
    token,
    fileName,
    folder: path.dirname(file),
    version,
    current,
    order,
    size: st.size,
    sha256,
    signature: pe.signature,
    signer: pe.signer,
    signerChanged,
    checksum,
    blockers
  }
}

/** Installers already on this PC (Downloads, Desktop; top level only). */
async function scan(): Promise<UpdateCandidate[]> {
  const dirs = new Set<string>()
  for (const k of ['downloads', 'desktop'] as const) {
    try {
      dirs.add(app.getPath(k))
    } catch {
      /* folder not available */
    }
  }
  const found: string[] = []
  for (const d of dirs) {
    let names: string[]
    try {
      names = fs.readdirSync(d)
    } catch {
      continue
    }
    for (const n of names) if (versionFromFileName(n)) found.push(path.join(d, n))
  }
  const out: UpdateCandidate[] = []
  for (const f of found.slice(0, 10)) {
    try {
      out.push(await inspectInstaller(f))
    } catch {
      /* unreadable file: skip */
    }
  }
  return out.sort((a, b) =>
    parseVersion(a.version) && parseVersion(b.version) ? compareVersions(b.version, a.version) : 0
  )
}

async function install(token: unknown, allowOlder: unknown): Promise<void> {
  const s = typeof token === 'string' ? staged.get(token) : undefined
  if (!s) throw new Error('UPDATE_EXPIRED')
  const c = await inspectInstaller(s.file)
  if (c.sha256 !== s.sha256) throw new Error('UPDATE_CHANGED')
  if (c.blockers.length) throw new Error('UPDATE_BLOCKED')
  if (c.order <= 0 && allowOlder !== true) throw new Error('UPDATE_NOT_NEWER')
  // Copy to a folder only this user writes, then verify the copy, so the file that runs
  // is the file that was checked (no swap between check and run).
  const dir = path.join(app.getPath('userData'), 'updates')
  fs.mkdirSync(dir, { recursive: true })
  for (const old of fs.readdirSync(dir)) fs.rmSync(path.join(dir, old), { force: true })
  const copy = path.join(dir, `Fuyplex-${s.version}-setup.exe`)
  fs.copyFileSync(s.file, copy)
  if ((await hashFile(copy, 'sha256')) !== s.sha256) {
    fs.rmSync(copy, { force: true })
    throw new Error('UPDATE_CHANGED')
  }
  staged.clear()
  // electron-builder NSIS: /S silent, --force-run starts Fuyplex again when done.
  // Fuyplex's own variables (test profiles) must not reach the app the installer restarts.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('FUYPLEX_'))
  )
  const child = spawn(copy, ['/S', '--force-run'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env
  })
  child.unref()
  setTimeout(() => app.quit(), 400)
}

export function registerUpdateIpc(): void {
  ipcMain.handle(IPC.updateScan, () => scan())
  ipcMain.handle(IPC.updatePick, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = {
      title: 'Choose a Fuyplex installer',
      defaultPath: app.getPath('downloads'),
      properties: ['openFile'],
      filters: [{ name: 'Fuyplex installer', extensions: ['exe'] }]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    return inspectInstaller(r.filePaths[0])
  })
  ipcMain.handle(IPC.updateInstall, (_e, p: unknown) => {
    const o = typeof p === 'object' && p !== null ? (p as Record<string, unknown>) : {}
    return install(o.token, o.allowOlder)
  })
  ipcMain.handle(IPC.updateCheck, () => checkForUpdate())
  ipcMain.handle(IPC.updateOpenPage, async () => {
    if (lastPage) await shell.openExternal(lastPage)
  })
  ipcMain.handle(IPC.updateInfo, () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    packaged: app.isPackaged
  }))
}

/** Removes the staged installer copy left from the last update (it already ran). */
export function cleanupStagedUpdates(): void {
  const dir = path.join(app.getPath('userData'), 'updates')
  try {
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { force: true })
  } catch {
    /* nothing staged */
  }
}
