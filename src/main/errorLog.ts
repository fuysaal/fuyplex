/**
 * Local error report (Settings > General: "Keep a local error report"). Errors of the
 * app itself are written to errors.log in the profile folder so the user can send them
 * to support; Fuyplex never sends them anywhere. Terminal text and file contents are
 * never recorded; secrets, server names, addresses and the user's folder are masked.
 */
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { redact } from '../shared/redact'

export type ErrorSource = 'main' | 'window' | 'gpu' | 'renderer-gone' | 'child-gone'

export interface ErrorEntry {
  at: string
  source: ErrorSource
  message: string
  stack?: string
  /** Same error again right after, counted instead of written again. */
  repeats?: number
}

const MAX_MESSAGE = 1000
const MAX_STACK = 4000

const ADDRESS = '[address]'

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Folders and files of Fuyplex itself: in a path they are not a server of the same name. */
const OWN_PATHS = new Set(
  'app out main index renderer preload assets resources node_modules programs local appdata fuyplex'.split(
    ' '
  )
)

/** `run` is a stretch of hex digits, ":" and "."; `before` and `after` are its neighbours. */
function maskIPv6(run: string, before: string, after: string): string {
  if (/\w/.test(after)) return run
  // "node:fe80::1": the address starts behind the first colon.
  const start = /\w/.test(before) ? run.indexOf(':') + 1 : 0
  if (/\w/.test(before) && (start === 0 || run[start] === ':')) return run
  const rest = run.slice(start)
  // The end may be punctuation: "fe80::1: reset", "fe80::1."
  for (const addr of [rest, rest.replace(/\.+$/, ''), rest.replace(/:\.*$/, '')])
    if (/[\da-f]/i.test(addr) && net.isIPv6(addr))
      return run.slice(0, start) + ADDRESS + rest.slice(addr.length)
  return run
}

/** Masks where the user connects to: `names` (the saved servers), addresses and URLs. */
export function maskServers(text: string, names: readonly string[] = []): string {
  let s = text
    // Web and server addresses, with a user name or password (it may hold a "/") in them.
    .replace(
      /\b((?:https?|wss?|ssh|sftp|ftp|socks\w*|rdp|vnc|telnet):\/\/)(?:[^\s'"<>]*@)?[^\s/'"<>)]+/gi,
      `$1${ADDRESS}`
    )
    // "getaddrinfo ENOTFOUND db.example", "connect ECONNREFUSED 10.0.0.5:22"
    .replace(
      /\b((?:getaddrinfo|getnameinfo|query\w*|connect|bind|listen) E[A-Z_]+ )[^\s,;)]+/g,
      `$1${ADDRESS}`
    )
    .replace(/(?<![\w.+/\\-])[\w.+-]+@[\w-]+(?:\.[\w-]+)*/g, ADDRESS)
  for (const n of [...new Set(names)].sort((a, b) => b.length - a.length))
    if (n.length > 2)
      s = s.replace(
        new RegExp(
          `(?<![\\w.-]${OWN_PATHS.has(n.toLowerCase()) ? '|[^\\\\/][\\\\/]' : ''})${escapeRe(n)}(?![\\w-])`,
          'gi'
        ),
        ADDRESS
      )
  return s
    .replace(/(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w]|\.\d)/g, (m) =>
      net.isIPv4(m) ? ADDRESS : m
    )
    .replace(/[\da-f:.]{3,}/gi, (m, at: number, all: string) =>
      maskIPv6(m, all[at - 1] ?? '', all[at + m.length] ?? '')
    )
}

/** Message and stack without secrets and server names, and with the home folder as %USERPROFILE%. */
export function cleanError(
  e: { message?: unknown; stack?: unknown },
  home: string = os.homedir(),
  names: readonly string[] = []
): { message: string; stack?: string } {
  const tidy = (v: unknown, max: number): string => {
    // Far more than is kept, so that a huge text cannot keep the patterns busy.
    let s = (typeof v === 'string' ? v : String(v ?? '')).slice(0, max * 5)
    if (home) s = s.split(home).join('%USERPROFILE%')
    // Forward-slash form too (file:// URLs, Chromium stacks).
    if (home) s = s.split(home.replace(/\\/g, '/')).join('%USERPROFILE%')
    return redact(maskServers(s, names)).text.slice(0, max)
  }
  const message = tidy(e.message, MAX_MESSAGE) || 'unknown error'
  const stack = typeof e.stack === 'string' && e.stack ? tidy(e.stack, MAX_STACK) : undefined
  return stack ? { message, stack } : { message }
}

export class ErrorLog {
  private readonly file: string
  private readonly old: string
  private last: ErrorEntry | null = null
  /** The saved servers' addresses, to mask them. */
  servers: () => string[] = () => []

  constructor(
    dir: string,
    private readonly enabled: () => boolean,
    private readonly now: () => Date = () => new Date(),
    private readonly maxBytes = 512 * 1024
  ) {
    this.file = path.join(dir, 'errors.log')
    this.old = path.join(dir, 'errors.old.log')
  }

  /** Never throws: reporting an error must not cause another. */
  record(source: ErrorSource, err: unknown): void {
    try {
      if (!this.enabled()) return
      const e =
        typeof err === 'object' && err !== null
          ? (err as { message?: unknown; stack?: unknown })
          : { message: err }
      const c = cleanError(e, os.homedir(), this.servers())
      const last = this.last
      if (last && last.source === source && last.message === c.message) {
        last.repeats = (last.repeats ?? 0) + 1
        this.rewriteLast(last)
        return
      }
      const entry: ErrorEntry = { at: this.now().toISOString(), source, ...c }
      this.last = entry
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      const line = JSON.stringify(entry) + '\n'
      let size = 0
      try {
        size = fs.statSync(this.file).size
      } catch {
        /* new file */
      }
      if (size + line.length > this.maxBytes) {
        fs.rmSync(this.old, { force: true })
        fs.renameSync(this.file, this.old)
      }
      fs.appendFileSync(this.file, line)
    } catch {
      /* the disk is full or the folder is gone: nothing more to do */
    }
  }

  /** The last line again, with its repeat count. */
  private rewriteLast(e: ErrorEntry): void {
    const text = fs.readFileSync(this.file, 'utf8')
    const lines = text.split('\n').filter(Boolean)
    lines[lines.length - 1] = JSON.stringify(e)
    fs.writeFileSync(this.file, lines.join('\n') + '\n')
  }

  /** Entries of the current file, oldest first; unreadable lines are skipped. */
  entries(): ErrorEntry[] {
    const read = (f: string): ErrorEntry[] => {
      try {
        return fs
          .readFileSync(f, 'utf8')
          .split('\n')
          .filter(Boolean)
          .flatMap((l) => {
            try {
              return [JSON.parse(l) as ErrorEntry]
            } catch {
              return []
            }
          })
      } catch {
        return []
      }
    }
    return [...read(this.old), ...read(this.file)]
  }

  /** Plain text for support: the app and system, then the newest errors. */
  report(about: { version: string; os: string; electron: string }, max = 100): string {
    // Again here: versions up to 0.9.7 kept server names, and servers are added later.
    const names = this.servers()
    const list = this.entries()
      .slice(-max)
      .map((e) => ({ ...e, ...cleanError(e, os.homedir(), names) }))
    const lines = [
      `Fuyplex ${about.version} error report`,
      `System: ${about.os} · Electron ${about.electron}`,
      `Errors: ${list.length}${list.length === max ? ' (newest only)' : ''}`,
      ''
    ]
    for (const e of list) {
      lines.push(`[${e.at}] ${e.source}: ${e.message}${e.repeats ? ` (×${e.repeats + 1})` : ''}`)
      if (e.stack) lines.push(...e.stack.split('\n').map((s) => '    ' + s.trim()))
    }
    if (list.length === 0) lines.push('No errors recorded.')
    return lines.join('\n') + '\n'
  }

  clear(): void {
    fs.rmSync(this.file, { force: true })
    fs.rmSync(this.old, { force: true })
    this.last = null
  }
}

/**
 * Records the app's own failures: main-process exceptions (without changing what
 * Electron does with them), windows and helper processes that die, and errors the
 * window reports. Plus the IPC for Settings > About.
 */
export function registerErrorLog(
  log: ErrorLog,
  d: {
    ipcMain: Electron.IpcMain
    app: Electron.App
    dialog: Electron.Dialog
    BrowserWindow: typeof Electron.BrowserWindow
    channels: { report: string; get: string; save: string; clear: string }
    about(): { version: string; os: string; electron: string }
    enabled(): boolean
  }
): void {
  // A monitor sees the exception but leaves Electron's own handling as it is.
  process.on('uncaughtExceptionMonitor', (err) => log.record('main', err))
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled rejection in the main process:', reason)
    log.record('main', reason)
  })
  d.app.on('render-process-gone', (_e, _wc, info) => {
    if (info.reason === 'clean-exit') return
    log.record('renderer-gone', { message: `window ${info.reason} (exit code ${info.exitCode})` })
  })
  d.app.on('child-process-gone', (_e, info) => {
    if (info.reason === 'clean-exit') return
    log.record(info.type === 'GPU' ? 'gpu' : 'child-gone', {
      message: `${info.type} process ${info.reason} (exit code ${info.exitCode})${info.name ? ` ${info.name}` : ''}`
    })
  })
  // The window may report at most a few errors a second (a render loop).
  let windowBudget = { at: 0, n: 0 }
  d.ipcMain.on(d.channels.report, (_e, p: unknown) => {
    if (typeof p !== 'object' || p === null) return
    const now = Date.now()
    if (now - windowBudget.at > 1000) windowBudget = { at: now, n: 0 }
    if (++windowBudget.n > 5) return
    const r = p as { message?: unknown; stack?: unknown }
    log.record('window', {
      message: typeof r.message === 'string' ? r.message : 'unknown error',
      stack: typeof r.stack === 'string' ? r.stack : undefined
    })
  })
  d.ipcMain.handle(d.channels.get, () => ({
    count: log.entries().length,
    report: log.report(d.about()),
    enabled: d.enabled()
  }))
  d.ipcMain.handle(d.channels.save, async (e) => {
    const win = d.BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.SaveDialogOptions = {
      title: 'Save the error report',
      defaultPath: path.join(d.app.getPath('desktop'), 'Fuyplex-error-report.txt'),
      filters: [{ name: 'Text', extensions: ['txt'] }]
    }
    const r = win ? await d.dialog.showSaveDialog(win, opts) : await d.dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return false
    fs.writeFileSync(r.filePath, log.report(d.about()))
    return true
  })
  d.ipcMain.handle(d.channels.clear, () => log.clear())
}
