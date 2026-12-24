import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { systemTool } from '../programPath'
import { testHooksAllowed } from '../testHooks'
import { readJsonSafe, writeJsonAtomic } from '../store/jsonFile'
import { loadNodePty } from './pty'

/**
 * RDP opens the Windows client (mstsc.exe) instead of embedding a viewer:
 * no extra native code, and Windows keeps handling NLA, smart cards, etc.
 *
 * A saved password is handed over through a temporary Windows credential
 * (TERMSRV/<host>) that is removed when mstsc exits. A credential the user
 * saved themselves is never overwritten or removed.
 */

const CMDKEY = systemTool('cmdkey.exe')

export interface RdpTarget {
  host: string
  port: number
  username: string
  password: string | null
}

export interface RdpDeps {
  /** Folder for temporary .rdp files. */
  dir: string
  run(cmd: string, args: string[]): Promise<{ code: number; stdout: string }>
  /** Adds the temporary Windows credential; false when Windows did not take it. */
  addCredential(target: string, username: string, password: string): Promise<boolean>
  /** Full path of mstsc.exe, or null when Remote Desktop Connection is not installed. */
  client(): string | null
  launch(cmd: string, args: string[]): Pick<ChildProcess, 'on' | 'once'>
  writeFile(file: string, data: string): void
  removeFile(file: string): void
  /** Credentials Fuyplex added and has not removed yet (survives a crash). */
  ledger: {
    list(): string[]
    add(target: string): void
    remove(target: string): void
  }
}

/** Host part as Windows expects it in TERMSRV/ and full address (IPv6 in brackets). */
export function rdpAddress(host: string, port: number): string {
  const h = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  return port === 3389 ? h : `${h}:${port}`
}

/** Contents of a minimal .rdp file. Values never contain line breaks (validated). */
export function rdpFile(t: RdpTarget): string {
  const lines = [
    `full address:s:${rdpAddress(t.host, t.port)}`,
    'prompt for credentials:i:0',
    'screen mode id:i:2',
    'authentication level:i:2'
  ]
  if (t.username !== '') lines.push(`username:s:${t.username}`)
  // mstsc reads .rdp files as UTF-16 or ANSI; UTF-16LE with BOM keeps non-ASCII names.
  return lines.join('\r\n') + '\r\n'
}

const SAFE = /^[^\r\n\0"]*$/
/** cmdkey reads the password from its console: a control character would edit the line. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f]/

/** cmdkey cuts a longer answer short, or stores an empty password, and reports success. */
const MAX_PASSWORD = 255

export function isValidRdpTarget(t: RdpTarget): boolean {
  return (
    t.host !== '' &&
    !/\s/.test(t.host) &&
    SAFE.test(t.host) &&
    SAFE.test(t.username) &&
    (t.password === null || !CONTROL.test(t.password))
  )
}

export async function openRdp(t: RdpTarget, deps: RdpDeps): Promise<void> {
  if (!isValidRdpTarget(t)) throw new Error('INVALID_ARGS')
  // Windows 11 23H2+ lets people uninstall Remote Desktop Connection; say so instead of failing silently.
  const exe = deps.client()
  if (!exe) throw new Error('RDP_NO_CLIENT')
  const target = `TERMSRV/${t.host}`
  let addedCredential = false
  // Without a credential (also for a password that is too long for it) mstsc asks.
  if (t.password !== null && t.password.length <= MAX_PASSWORD && t.username !== '') {
    const existing = await deps.run(CMDKEY, [`/list:${target}`])
    // The header line ("Currently stored credentials for TERMSRV/x:", localised) names
    // the target too; a stored entry adds a second mention. Language independent.
    const mentions = existing.stdout.toLowerCase().split(target.toLowerCase()).length - 1
    // One Fuyplex added and could not remove (crash, quit while mstsc ran) is still ours.
    const ours = deps.ledger.list().includes(target)
    const hasOwn = mentions >= 2 && !ours
    if (!hasOwn) {
      deps.ledger.add(target)
      const added = await deps.addCredential(target, t.username, t.password).catch(() => false)
      if (!added) {
        // Not ours any more: one that the user saves later under this name must stay.
        await deps.run(CMDKEY, [`/delete:${target}`]).catch(() => undefined)
        deps.ledger.remove(target)
        throw new Error('RDP_FAILED')
      }
      addedCredential = true
    }
  }

  fs.mkdirSync(deps.dir, { recursive: true })
  const file = path.join(deps.dir, `${Date.now()}-${process.pid}.rdp`)
  deps.writeFile(file, '﻿' + rdpFile(t))

  const cleanup = (): void => {
    try {
      deps.removeFile(file)
    } catch {
      /* already gone */
    }
    if (addedCredential) {
      void deps
        .run(CMDKEY, [`/delete:${target}`])
        .then(() => deps.ledger.remove(target))
        .catch(() => {})
    }
  }

  let child: Pick<ChildProcess, 'on' | 'once'>
  try {
    child = deps.launch(exe, [file])
  } catch (err) {
    cleanup()
    throw new Error('RDP_FAILED', { cause: err })
  }
  // Report a client that could not start (spawn errors arrive after launch returns).
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', () => resolve())
    child.once('error', (err) => {
      cleanup()
      reject(new Error('RDP_FAILED', { cause: err }))
    })
  })
  child.on('exit', cleanup)
}

/** mstsc.exe in System32 (E2E runs may point elsewhere with FUYPLEX_MSTSC). */
export function findMstsc(): string | null {
  const override = testHooksAllowed() ? process.env.FUYPLEX_MSTSC : undefined
  const exe =
    override ?? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'mstsc.exe')
  return fs.existsSync(exe) ? exe : null
}

/** Removes every credential Fuyplex added; run at start-up and on quit. */
export async function cleanupRdpCredentials(deps: Pick<RdpDeps, 'run' | 'ledger'>): Promise<void> {
  for (const target of deps.ledger.list()) {
    await deps.run(CMDKEY, [`/delete:${target}`]).catch(() => undefined)
    deps.ledger.remove(target)
  }
}

/** Ledger kept as a JSON list in `file`. */
export function fileLedger(file: string): RdpDeps['ledger'] {
  const read = (): string[] => {
    const v = readJsonSafe<unknown>(file, [])
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  }
  return {
    list: read,
    add: (t) => {
      const l = read()
      if (!l.includes(t)) writeJsonAtomic(file, [...l, t])
    },
    remove: (t) =>
      writeJsonAtomic(
        file,
        read().filter((x) => x !== t)
      )
  }
}

/** How long cmdkey may take to ask for the password and store it. */
const CMDKEY_WAIT_MS = 15_000

/**
 * cmdkey gets the password as the answer to its own question, on a hidden console. In its
 * arguments every program of this user could read it, and process logs would keep it.
 */
export function addCredential(
  target: string,
  username: string,
  password: string
): Promise<boolean> {
  return new Promise((resolve) => {
    // Wide, so that the question (it names user and server) stays on one line.
    const pty = loadNodePty().spawn(CMDKEY, [`/generic:${target}`, `/user:${username}`, '/pass'], {
      cols: 1000,
      rows: 10
    })
    let asked = ''
    let answered = false
    const timer = setTimeout(() => pty.kill(), CMDKEY_WAIT_MS)
    pty.onData((d) => {
      if (answered) return
      asked += d
      // The question is in the language of Windows; the name of the credential is not.
      // The window title (OSC) is not the question.
      // eslint-disable-next-line no-control-regex
      if (!asked.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g, '').includes(target)) return
      answered = true
      pty.write(password + '\r')
    })
    pty.onExit((e) => {
      clearTimeout(timer)
      resolve(answered && e.exitCode === 0)
    })
  })
}

export function windowsRdpDeps(dir: string, ledgerFile: string): RdpDeps {
  return {
    dir,
    ledger: fileLedger(ledgerFile),
    client: findMstsc,
    addCredential,
    run: (cmd, args) =>
      new Promise((resolve) => {
        execFile(cmd, args, { windowsHide: true }, (err, stdout) => {
          const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0
          resolve({ code, stdout: String(stdout) })
        })
      }),
    launch: (cmd, args) => spawn(cmd, args, { detached: false, stdio: 'ignore' }),
    writeFile: (f, d) => fs.writeFileSync(f, Buffer.from(d, 'utf16le')),
    removeFile: (f) => fs.rmSync(f, { force: true })
  }
}
