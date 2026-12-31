import fs from 'node:fs'
import { redact } from '../../shared/redact'
import path from 'node:path'
import { createHash } from 'node:crypto'

/**
 * CSI, OSC (BEL or ST terminated), DCS/PM/APC strings, then every other escape
 * (ESC, intermediates 0x20-0x2f, final 0x30-0x7e: ESC ( B, ESC 7, ESC =, …), then
 * control characters other than tab and line breaks.
 */
const ANSI_SOURCE =
  '\\x1b\\[[0-?]*[ -/]*[@-~]|\\x1b\\][^\\x07\\x1b]*(?:\\x07|\\x1b\\\\)|\\x1b[P^_][^\\x1b]*\\x1b\\\\|\\x1b[ -/]*[0-OQ-Z\\\\`-~]'
const ANSI = new RegExp(`${ANSI_SOURCE}|[\\x00-\\x08\\x0b-\\x0c\\x0e-\\x1a\\x1c-\\x1f\\x7f]`, 'g')
const COMPLETE_AT_START = new RegExp(`^(?:${ANSI_SOURCE})`)

/**
 * Moves to the start of a row (CUP "ESC[r;1H" / "ESC[rH", CNL "ESC[nE"): how the
 * Windows console starts a new line instead of CR LF. Kept as a line break.
 */
// eslint-disable-next-line no-control-regex
const ROW_START = /\x1b\[(?:\d*(?:;1)?H|\d*E)/g

export function stripAnsi(s: string): string {
  // A stray ESC left over from a broken sequence is dropped too.
  return s.replace(ROW_START, '\n').replace(ANSI, '').replaceAll('\x1b', '')
}

/**
 * Removes escape sequences from a stream of chunks. A sequence cut in two by a chunk
 * boundary is held back and completed by the next chunk.
 */
export class AnsiStripper {
  private carry = ''

  feed(chunk: string): string {
    let text = this.carry + chunk
    this.carry = ''
    const last = text.lastIndexOf('\x1b')
    if (last >= 0) {
      const tail = text.slice(last)
      if (!COMPLETE_AT_START.test(tail) && tail.length < 512) {
        this.carry = tail
        text = text.slice(0, last)
      }
    }
    return stripAnsi(text)
  }
}

const two = (n: number): string => String(n).padStart(2, '0')
const clock = (d: Date): string =>
  `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`

/** Puts "[HH:MM:SS] " before every line; CR LF becomes LF and lone CRs are dropped. */
export class LineStamper {
  /** Nothing but spaces seen on the current line yet. */
  private atLineStart = true
  /** Spaces at the start of the current line, held until it has text. */
  private pending = ''
  /** The last line written was blank: further blank lines are dropped. */
  private lastBlank = true

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Lines with text get a timestamp. Blank lines (Windows' console repaints
   * the screen with dozens of them) get none, and runs of them become one.
   */
  feed(text: string): string {
    const clean = text.replace(/\r\n/g, '\n').replace(/\r/g, '')
    let out = ''
    for (const ch of clean) {
      if (this.atLineStart) {
        if (ch === '\n') {
          if (!this.lastBlank) out += '\n'
          this.lastBlank = true
          this.pending = ''
          continue
        }
        if (ch === ' ' || ch === '\t') {
          if (this.pending.length < 65536) this.pending += ch
          continue
        }
        out += `[${clock(new Date(this.now()))}] ${this.pending}`
        this.pending = ''
        this.atLineStart = false
      }
      out += ch
      if (ch === '\n') {
        this.atLineStart = true
        this.lastBlank = false
      }
    }
    return out
  }
}

/** "2026-11-29_09-05-07_<label>.log" with characters Windows forbids replaced. */
export function logFileName(label: string, d: Date = new Date(), n = 0): string {
  const date = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
  const time =
    `${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}` + (n > 0 ? `-${n}` : '')
  // eslint-disable-next-line no-control-regex -- control characters are not allowed in file names
  const safe = label.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80)
  return `${date}_${time}_${safe}.log`
}

export interface SessionLog {
  /** File name in the log folder. */
  name?: string
  write(data: string): void
  /** The terminal size changed (kept in the .cast recording). */
  resize?(cols: number, rows: number): void
  /** Writes the footer and closes the file (synchronous: safe while quitting). */
  close(): void
}

/** Extras next to a log: a SHA-256 when it is closed, an asciinema recording. */
export interface LogOptions {
  checksum?: boolean
  cast?: { cols: number; rows: number } | null
  /** Mask secrets in each written line (passwords, tokens, keys). */
  redact?: boolean
}

/** Full paths of logs still being written: never pruned or moved while open. */
const openLogs = new Set<string>()
export const isLogOpen = (file: string): boolean => openLogs.has(path.resolve(file))

/** "<hex>  <name>" (sha256sum format) next to the log as <name>.sha256. */
export const checksumLine = (hex: string, name: string): string => `${hex}  ${name}\n`

/**
 * Plain-text record of one session (colours removed, timestamps per line), for
 * audit trails and pentest evidence. Writes are synchronous so nothing is lost when
 * Fuyplex quits; a failure stops the log (never the session) and calls `onError`.
 * With `checksum`, the SHA-256 of everything written goes to <name>.sha256 when the
 * log closes; with `cast`, the raw output is also kept as an asciinema v2 recording.
 */
export function openSessionLog(
  dir: string,
  label: string,
  onError: (reason: string) => void = () => {},
  opts: LogOptions = {}
): SessionLog {
  // Logs can hold secrets: owner-only on Linux / macOS (ignored on Windows).
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const now = new Date()
  let fd = -1
  let name = ''
  // Two sessions with the same label in the same second get "-1", "-2", ...
  for (let n = 0; fd < 0; n++) {
    name = logFileName(label, now, n)
    try {
      fd = fs.openSync(path.join(dir, name), 'wx', 0o600)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 99) throw err
    }
  }
  const file = path.resolve(dir, name)
  openLogs.add(file)
  const hash = opts.checksum ? createHash('sha256') : null
  let open = true
  const put = (text: string): void => {
    if (!open || text === '') return
    try {
      fs.writeSync(fd, text)
      hash?.update(text, 'utf8')
    } catch (err) {
      open = false
      openLogs.delete(file)
      try {
        fs.closeSync(fd)
      } catch {
        /* already closed */
      }
      const code = (err as NodeJS.ErrnoException).code
      onError(code === 'ENOSPC' ? 'the disk is full' : String((err as Error).message ?? err))
    }
  }

  // asciinema v2: a header line, then [seconds, "o" | "r", data] per event.
  let cast = -1
  const castFile = file.replace(/\.log$/, '.cast')
  const t0 = performance.now()
  const event = (kind: 'o' | 'r', data: string): void => {
    if (cast < 0) return
    try {
      const t = Math.round(performance.now() - t0) / 1000
      fs.writeSync(cast, JSON.stringify([t, kind, data]) + '\n')
    } catch {
      try {
        fs.closeSync(cast)
      } catch {
        /* already closed */
      }
      cast = -1
    }
  }
  // Raw replays cannot be masked reliably across cursor movements and repaints.
  if (opts.cast && !opts.redact) {
    try {
      cast = fs.openSync(castFile, 'wx', 0o600)
      openLogs.add(castFile)
      const header = {
        version: 2,
        width: opts.cast.cols,
        height: opts.cast.rows,
        timestamp: Math.floor(now.getTime() / 1000),
        title: label,
        env: { TERM: 'xterm-256color' }
      }
      fs.writeSync(cast, JSON.stringify(header) + '\n')
    } catch (err) {
      onError(`the recording could not be started: ${(err as Error).message}`)
      cast = -1
    }
  }

  const stripper = new AnsiStripper()
  const stamper = new LineStamper()
  // The shell's private OSC 133 markers can span PTY writes. Never replay them.
  let carry = ''
  const withoutMarkers = (chunk: string): string => {
    // CMD uses ST (ESC + backslash), which can itself straddle two writes.
    const data = (carry + chunk).replace(
      // eslint-disable-next-line no-control-regex
      /\x1b\]133;P;fuyplex=[a-f0-9]{32}(?:;end|;run|;echo)?(?:\x07|\x1b\\)/g,
      ''
    )
    carry = ''
    const last = data.lastIndexOf('\x1b', data.length - 2)
    const prefix = '\x1b]133;P;fuyplex='
    if (last >= 0 && data.length - last < 64) {
      const tail = data.slice(last)
      if (
        prefix.startsWith(tail) ||
        // eslint-disable-next-line no-control-regex
        (tail.startsWith(prefix) && /^[a-z0-9;]*\x1b?$/.test(tail.slice(prefix.length)))
      ) {
        carry = tail
        return data.slice(0, last)
      }
    }
    if (data.endsWith('\x1b')) {
      carry = '\x1b'
      return data.slice(0, -1)
    }
    return data
  }
  // A token can arrive one keystroke at a time. Bound memory on unterminated lines
  // and omit the entire oversized line rather than exposing an unmatched suffix.
  let pending = ''
  let oversized = false
  const writeText = (text: string): void => {
    if (!opts.redact) return put(text)
    let start = 0
    let output = ''
    while (start < text.length) {
      const newline = text.indexOf('\n', start)
      const end = newline < 0 ? text.length : newline
      if (pending.length + end - start > 65536) {
        oversized = true
        pending = ''
      }
      if (newline < 0) {
        if (!oversized) pending += text.slice(start)
        break
      }
      output += oversized ? '[REDACTED long line]\n' : pending + text.slice(start, newline + 1)
      pending = ''
      oversized = false
      start = newline + 1
    }
    if (output) put(redact(output).text)
  }
  put(`# Fuyplex session log: ${label}, started ${now.toISOString()}\n`)
  return {
    name,
    write: (data) => {
      const visible = withoutMarkers(data)
      if (!visible) return
      event('o', visible)
      writeText(stamper.feed(stripper.feed(visible)))
    },
    resize: (cols, rows) => event('r', `${cols}x${rows}`),
    close: () => {
      if (cast >= 0) {
        try {
          fs.closeSync(cast)
        } catch {
          /* already closed */
        }
        cast = -1
      }
      openLogs.delete(castFile)
      if (!open) return
      if (pending || oversized) writeText('\n')
      put(`\n# session ended ${new Date().toISOString()}\n`)
      open = false
      openLogs.delete(file)
      try {
        fs.closeSync(fd)
      } catch {
        /* already closed */
      }
      if (hash) {
        try {
          fs.writeFileSync(file + '.sha256', checksumLine(hash.digest('hex'), name), { flag: 'wx' })
        } catch (err) {
          onError(`the checksum could not be written: ${(err as Error).message}`)
        }
      }
    }
  }
}
