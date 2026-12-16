import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { LogEntry, LogRetention, LogVerdict } from '../../shared/logs'
import { isLogOpen } from './sessionLog'

/** Only files Fuyplex wrote (see logFileName) are listed, read or pruned. */
const LOG_NAME = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?:-\d+)?_(.+)\.log$/
const DAY_MS = 24 * 60 * 60 * 1000
/** Longest log shown in full; bigger ones show their end. */
export const MAX_READ = 8 * 1024 * 1024
/** Longest recording the player loads. */
export const MAX_CAST = 64 * 1024 * 1024

/** Files that belong to a log: its checksum and its recording. */
export const siblings = (name: string): string[] => [
  name + '.sha256',
  name.replace(/\.log$/, '.cast')
]

const exists = (f: string): boolean => {
  try {
    return fs.statSync(f).isFile()
  } catch {
    return false
  }
}
const MAX_LIST = 5000

export const isLogName = (n: unknown): n is string =>
  typeof n === 'string' && n.length <= 255 && !/[\\/]/.test(n) && LOG_NAME.test(n)

/** How long logs are kept; null keeps them for ever. */
export function retentionMs(r: LogRetention, customDays: number): number | null {
  switch (r) {
    case 'none':
      return 0
    case 'day':
      return DAY_MS
    case 'week':
      return 7 * DAY_MS
    case 'month':
      return 30 * DAY_MS
    case 'custom':
      return customDays * DAY_MS
    default:
      return null
  }
}

/** Logs in `dir`, newest first; an absent folder has none. */
export function listLogs(dir: string): LogEntry[] {
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  const out: LogEntry[] = []
  for (const name of names) {
    const m = LOG_NAME.exec(name)
    if (!m) continue
    let st: fs.Stats
    try {
      st = fs.statSync(path.join(dir, name))
    } catch {
      continue
    }
    if (!st.isFile()) continue
    const [, y, mo, d, h, mi, s, label] = m
    out.push({
      name,
      label,
      started: new Date(+y, +mo - 1, +d, +h, +mi, +s).getTime(),
      modified: st.mtimeMs,
      size: st.size,
      checksum: exists(path.join(dir, name + '.sha256')),
      cast: exists(path.join(dir, name.replace(/\.log$/, '.cast'))),
      open: isLogOpen(path.join(dir, name))
    })
  }
  out.sort((a, b) => b.started - a.started || b.name.localeCompare(a.name))
  return out.slice(0, MAX_LIST)
}

/** Text of one log (its last MAX_READ bytes when longer). */
export function readLog(dir: string, name: string): { text: string; truncated: boolean } {
  if (!isLogName(name)) throw new Error('INVALID_ARGS')
  const file = path.join(dir, name)
  const size = fs.statSync(file).size
  if (size <= MAX_READ) return { text: fs.readFileSync(file, 'utf8'), truncated: false }
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(MAX_READ)
    fs.readSync(fd, buf, 0, MAX_READ, size - MAX_READ)
    // Start at a whole line.
    const text = buf.toString('utf8')
    return { text: text.slice(text.indexOf('\n') + 1), truncated: true }
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * Deletes logs last written longer ago than `maxAgeMs`. A log still being
 * written (an open session) is locked by Windows and simply stays.
 */
export function pruneLogs(dir: string, maxAgeMs: number | null, now = Date.now()): number {
  if (maxAgeMs === null) return 0
  let removed = 0
  for (const e of listLogs(dir)) {
    // A log still being written is never pruned (Windows would let it go).
    if (e.open || now - e.modified <= maxAgeMs) continue
    try {
      fs.unlinkSync(path.join(dir, e.name))
      removed++
    } catch {
      continue
    }
    for (const f of siblings(e.name)) fs.rmSync(path.join(dir, f), { force: true })
  }
  return removed
}

/** Compares a log with its .sha256 (written when the log closed). */
export async function verifyLog(dir: string, name: string): Promise<LogVerdict> {
  if (!isLogName(name)) throw new Error('INVALID_ARGS')
  let want: string
  try {
    want = fs
      .readFileSync(path.join(dir, name + '.sha256'), 'utf8')
      .trim()
      .split(/\s+/)[0]
  } catch {
    return 'missing'
  }
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    fs.createReadStream(path.join(dir, name))
      .on('data', (b) => hash.update(b))
      .on('end', resolve)
      .on('error', reject)
  })
  return hash.digest('hex') === want.toLowerCase() ? 'ok' : 'modified'
}

/** The asciinema recording of a log. */
export function readCast(dir: string, name: string): string {
  if (!isLogName(name)) throw new Error('INVALID_ARGS')
  const f = path.join(dir, name.replace(/\.log$/, '.cast'))
  if (fs.statSync(f).size > MAX_CAST) throw new Error('TOO_LARGE')
  return fs.readFileSync(f, 'utf8')
}
