import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { parseCliRequest, type CliRequest, type CliResult, cliFailure } from '../../shared/cli'
import type { CliAudit } from './service'

const ID = /^[a-f0-9]{32}$/
const MAX_REQUEST = 64 * 1024
const MAX_RESPONSE = 16 * 1024 * 1024
const MAX_QUEUE = 64
const MAX_SEEN = 20_000
const MAX_AGE = 30_000
export const CLI_FOLDER = 'cli-local'
const DESCRIPTOR = 'session.json'

interface Session {
  version: 1
  pid: number
  id: string
  key: string
}
interface RequestEnvelope {
  at: number
  request: CliRequest
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}
function checkDirectory(dir: string): void {
  const s = fs.lstatSync(dir)
  if (!s.isDirectory() || s.isSymbolicLink() || !samePath(fs.realpathSync(dir), path.resolve(dir)))
    throw new Error('IPC_FAILED')
  if (process.platform !== 'win32' && (s.uid !== process.getuid?.() || (s.mode & 0o077) !== 0))
    throw new Error('IPC_FAILED')
}

/** No endpoint data is written before the directory is private. No TCP or named-pipe listener. */
function windowsPrivate(dir: string, create: boolean): void {
  const script = [
    '$ErrorActionPreference="Stop"',
    '$p=$env:FUYPLEX_CLI_ACL_PATH',
    '$u=[System.Security.Principal.WindowsIdentity]::GetCurrent().User',
    'if($env:FUYPLEX_CLI_ACL_NEW -eq "1"){',
    '$a=New-Object System.Security.AccessControl.DirectorySecurity',
    '$a.SetOwner($u);$a.SetAccessRuleProtection($true,$false)',
    '$r=New-Object System.Security.AccessControl.FileSystemAccessRule($u,"FullControl","ContainerInherit,ObjectInherit","None","Allow")',
    '$a.AddAccessRule($r);[System.IO.Directory]::SetAccessControl($p,$a)',
    '}',
    '$a=[System.IO.Directory]::GetAccessControl($p)',
    'if(!$a.AreAccessRulesProtected -or $a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $u.Value){exit 1}',
    '$rules=@($a.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))',
    'if(!$rules.Count -or @($rules | Where-Object {$_.IdentityReference.Value -ne $u.Value -or $_.AccessControlType -ne "Allow"}).Count){exit 1}'
  ].join('\n')
  execFileSync(
    path.join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    ),
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64')
    ],
    {
      windowsHide: true,
      timeout: 5000,
      stdio: 'ignore',
      env: {
        ...process.env,
        FUYPLEX_CLI_ACL_PATH: dir,
        FUYPLEX_CLI_ACL_NEW: create ? '1' : '0',
        POWERSHELL_TELEMETRY_OPTOUT: '1',
        POWERSHELL_UPDATECHECK: 'Off'
      }
    }
  )
}
export function privateDirectory(dir: string): void {
  let created = false
  try {
    fs.mkdirSync(dir, { mode: 0o700 })
    created = true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  checkDirectory(dir)
  if (process.platform === 'win32') windowsPrivate(dir, created)
  checkDirectory(dir)
}
function readFile(file: string, limit: number): Buffer {
  const st = fs.lstatSync(file)
  if (!st.isFile() || st.isSymbolicLink() || st.size > limit || st.nlink !== 1)
    throw new Error('IPC_FAILED')
  if (process.platform !== 'win32' && (st.uid !== process.getuid?.() || (st.mode & 0o077) !== 0))
    throw new Error('IPC_FAILED')
  const raw = fs.readFileSync(file)
  if (raw.length > limit) throw new Error('IPC_FAILED')
  return raw
}
function writeAtomic(file: string, data: string): void {
  const tmp = file + '.' + randomBytes(12).toString('hex') + '.tmp'
  try {
    fs.writeFileSync(tmp, data, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    fs.renameSync(tmp, file)
  } finally {
    try {
      fs.unlinkSync(tmp)
    } catch {
      /* gone */
    }
  }
}
function unlink(file: string): void {
  try {
    fs.unlinkSync(file)
  } catch {
    /* gone or unavailable */
  }
}

export function readSession(dir: string): Session {
  checkDirectory(dir)
  if (process.platform === 'win32') windowsPrivate(dir, false)
  const v = JSON.parse(
    readFile(path.join(dir, DESCRIPTOR), 4096).toString('utf8')
  ) as Partial<Session>
  if (
    v.version !== 1 ||
    !Number.isInteger(v.pid) ||
    !v.pid ||
    v.pid < 1 ||
    typeof v.id !== 'string' ||
    !ID.test(v.id) ||
    typeof v.key !== 'string' ||
    !/^[a-f0-9]{64}$/.test(v.key)
  )
    throw new Error('APP_CLOSED')
  try {
    process.kill(v.pid, 0)
  } catch {
    throw new Error('APP_CLOSED')
  }
  return v as Session
}
function sessionDir(dir: string, s: Session): string {
  return path.join(dir, s.id)
}
function aad(session: Session, id: string, kind: string): Buffer {
  return Buffer.from('fuyplex-cli-v1:' + session.id + ':' + id + ':' + kind)
}
export function seal(s: Session, id: string, kind: string, data: unknown): string {
  const iv = randomBytes(12)
  const enc = createCipheriv('aes-256-gcm', Buffer.from(s.key, 'hex'), iv)
  enc.setAAD(aad(s, id, kind))
  const out = Buffer.concat([enc.update(JSON.stringify(data), 'utf8'), enc.final()])
  return Buffer.concat([iv, enc.getAuthTag(), out]).toString('base64')
}
export function open(s: Session, id: string, kind: string, text: string): unknown {
  const msg = Buffer.from(text, 'base64')
  if (msg.length < 28) throw new Error('IPC_FAILED')
  const dec = createDecipheriv('aes-256-gcm', Buffer.from(s.key, 'hex'), msg.subarray(0, 12))
  dec.setAAD(aad(s, id, kind))
  dec.setAuthTag(msg.subarray(12, 28))
  return JSON.parse(Buffer.concat([dec.update(msg.subarray(28)), dec.final()]).toString('utf8'))
}
export function defaultCliProfile(): string {
  const home = os.homedir()
  const base =
    process.platform === 'win32'
      ? process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
      : process.env.XDG_CONFIG_HOME || path.join(home, '.config')
  return path.join(base, 'fuyplex')
}
const syncSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** No app launch, no network or fallback to saved credentials. */
export async function requestCli(
  dir: string,
  req: CliRequest,
  signal?: AbortSignal
): Promise<CliResult> {
  let s: Session
  try {
    s = readSession(dir)
    checkDirectory(sessionDir(dir, s))
  } catch {
    return cliFailure('APP_CLOSED')
  }
  const id = randomBytes(16).toString('hex')
  const mailbox = sessionDir(dir, s)
  const request = path.join(mailbox, 'q-' + id)
  const response = path.join(mailbox, 'r-' + id)
  const cancel = path.join(mailbox, 'c-' + id)
  const deadline = Date.now() + (req.kind === 'hosts' ? 5000 : req.timeout * 1000 + 5000)
  try {
    if (signal?.aborted) return cliFailure('CANCELLED')
    writeAtomic(request, seal(s, id, 'request', { at: Date.now(), request: req }))
    while (Date.now() < deadline) {
      if (signal?.aborted) {
        writeAtomic(cancel, seal(s, id, 'cancel', { at: Date.now() }))
        return cliFailure('CANCELLED')
      }
      if (!fs.existsSync(path.join(dir, DESCRIPTOR))) return cliFailure('APP_CLOSED')
      if (fs.existsSync(response)) {
        const result = open(
          s,
          id,
          'response',
          readFile(response, MAX_RESPONSE).toString('ascii')
        ) as CliResult
        return result
      }
      try {
        process.kill(s.pid, 0)
      } catch {
        return cliFailure('APP_CLOSED')
      }
      await syncSleep(50)
    }
    writeAtomic(cancel, seal(s, id, 'cancel', { at: Date.now() }))
    return cliFailure('TIMEOUT')
  } catch {
    return cliFailure('IPC_FAILED')
  } finally {
    unlink(request)
    unlink(response)
  }
}

/** A bounded, encrypted, filesystem-only local mailbox while the app is enabled and unlocked. */
export class CliMailbox {
  private s: Session | null = null
  private watcher?: fs.FSWatcher
  private timer?: ReturnType<typeof setInterval>
  private readonly seen = new Set<string>()
  private readonly running = new Map<string, AbortController>()
  constructor(
    private readonly dir: string,
    private readonly serve: (r: CliRequest, signal: AbortSignal) => Promise<CliResult>
  ) {}
  active(): boolean {
    return this.s !== null
  }
  start(): void {
    if (this.s) return
    privateDirectory(this.dir)
    // A crashed process must not leave usable capabilities or executable requests.
    const descriptor = path.join(this.dir, DESCRIPTOR)
    if (fs.existsSync(descriptor)) {
      const previous = JSON.parse(readFile(descriptor, 4096).toString('utf8')) as Partial<Session>
      if (
        typeof previous.id !== 'string' ||
        !ID.test(previous.id) ||
        !Number.isInteger(previous.pid) ||
        !previous.pid ||
        previous.pid < 1
      )
        throw new Error('IPC_FAILED')
      let alive = false
      try {
        process.kill(previous.pid, 0)
        alive = true
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e
      }
      if (alive && previous.pid !== process.pid) throw new Error('IPC_FAILED')
      const stale = path.join(this.dir, previous.id)
      if (fs.existsSync(stale)) {
        checkDirectory(stale)
        for (const name of fs.readdirSync(stale)) {
          if (/^[qrc]-[a-f0-9]{32}(?:\.[a-f0-9]{24}\.tmp)?$/.test(name))
            unlink(path.join(stale, name))
        }
        fs.rmdirSync(stale)
      }
      unlink(descriptor)
    }
    const s: Session = {
      version: 1,
      pid: process.pid,
      id: randomBytes(16).toString('hex'),
      key: randomBytes(32).toString('hex')
    }
    const mailbox = sessionDir(this.dir, s)
    privateDirectory(mailbox)
    this.s = s
    this.seen.clear()
    writeAtomic(path.join(this.dir, DESCRIPTOR), JSON.stringify(s))
    try {
      this.watcher = fs.watch(mailbox, () => this.scan())
    } catch {
      /* bounded polling fallback */
    }
    this.timer = setInterval(() => this.scan(), 250)
    this.timer.unref()
  }
  stop(): void {
    const s = this.s
    if (!s) return
    this.s = null
    this.watcher?.close()
    clearInterval(this.timer)
    for (const ctrl of this.running.values()) ctrl.abort()
    this.running.clear()
    // Only remove the descriptor for our own session; stale data is encrypted and never processed.
    try {
      const v = JSON.parse(
        readFile(path.join(this.dir, DESCRIPTOR), 4096).toString('utf8')
      ) as Session
      if (v.id === s.id) unlink(path.join(this.dir, DESCRIPTOR))
      const dir = sessionDir(this.dir, s)
      checkDirectory(dir)
      for (const name of fs.readdirSync(dir)) {
        if (/^[qrc]-[a-f0-9]{32}(?:\.[a-f0-9]{24}\.tmp)?$/.test(name)) unlink(path.join(dir, name))
      }
      fs.rmdirSync(dir)
    } catch {
      /* no recursive deletion, never follow alternate paths */
    }
  }
  private scan(): void {
    const s = this.s
    if (!s) return
    const dir = sessionDir(this.dir, s)
    let entries: string[]
    try {
      checkDirectory(dir)
      const all = fs.readdirSync(dir)
      for (const name of all) {
        if (!/^r-[a-f0-9]{32}$/.test(name)) continue
        const file = path.join(dir, name)
        try {
          if (Date.now() - fs.lstatSync(file).mtimeMs > 60_000) unlink(file)
        } catch {
          /* gone */
        }
      }
      entries = all.filter((n) => /^[qc]-[a-f0-9]{32}$/.test(n)).slice(0, MAX_QUEUE * 4)
    } catch {
      this.stop()
      return
    }
    for (const name of entries) {
      if (/^c-[a-f0-9]{32}$/.test(name)) {
        const id = name.slice(2),
          file = path.join(dir, name)
        try {
          open(s, id, 'cancel', readFile(file, MAX_REQUEST).toString('ascii'))
          this.running.get(id)?.abort()
          this.seen.add(id)
        } catch {
          /* invalid */
        }
        unlink(file)
      }
    }
    for (const name of entries) {
      if (!/^q-[a-f0-9]{32}$/.test(name)) continue
      const id = name.slice(2),
        file = path.join(dir, name)
      if (this.seen.has(id) || this.seen.size >= MAX_SEEN) {
        unlink(file)
        continue
      }
      let req: CliRequest | null
      try {
        const data = open(
          s,
          id,
          'request',
          readFile(file, MAX_REQUEST).toString('ascii')
        ) as RequestEnvelope
        req =
          Number.isFinite(data.at) && Math.abs(Date.now() - data.at) < MAX_AGE
            ? parseCliRequest(data.request)
            : null
      } catch {
        req = null
      }
      unlink(file)
      if (!req) continue
      this.seen.add(id)
      if (this.running.size >= 4) {
        try {
          writeAtomic(path.join(dir, 'r-' + id), seal(s, id, 'response', cliFailure('BUSY')))
        } catch {
          /* no response */
        }
        continue
      }
      const ctrl = new AbortController()
      this.running.set(id, ctrl)
      void this.serve(req, ctrl.signal)
        .catch(() => cliFailure('IPC_FAILED'))
        .then((result) => {
          this.running.delete(id)
          if (this.s !== s) return
          try {
            writeAtomic(path.join(dir, 'r-' + id), seal(s, id, 'response', result))
          } catch {
            /* client times out */
          }
        })
    }
  }
}
export function appendCliAudit(dir: string, entry: CliAudit): void {
  checkDirectory(dir)
  const file = path.join(dir, 'audit.jsonl')
  if (fs.existsSync(file)) {
    const s = fs.lstatSync(file)
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || s.size > 10 * 1024 * 1024)
      throw new Error('AUDIT_UNAVAILABLE')
  }
  fs.appendFileSync(file, JSON.stringify(entry) + '\n', { mode: 0o600, encoding: 'utf8' })
}
