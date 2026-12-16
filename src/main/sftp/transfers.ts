import { randomUUID } from 'node:crypto'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { TransferDirection, TransferInfo } from '../../shared/sftp'
import type { FileSystem } from './fsTypes'

export interface TransferJob {
  /** Pane that started the transfer. */
  owner: string
  /** SFTP session of `src`; null for this PC. */
  from: string | null
  /** SFTP session of `dst`; null for this PC. */
  to: string | null
  src: FileSystem
  /** File or folder to copy. */
  srcPath: string
  dst: FileSystem
  /** Folder the copy goes into; the name is kept. */
  dstDir: string
}

interface Item {
  info: TransferInfo
  job: TransferJob
  overwrite: boolean
  abort: AbortController | null
  /** Set when the session ended: the failure reason, and no cleanup on a dead channel. */
  ended: string | null
  /** (time, bytes) samples of the last few seconds, for the speed. */
  samples: Array<[number, number]>
  lastEmit: number
}

/** Speed is averaged over this window. */
const SPEED_WINDOW_MS = 3000
/** Folder copies stop here instead of recursing without end. */
const MAX_DEPTH = 64
/** Cleanup of a partial file never holds up the queue longer than this. */
const CLEANUP_MS = 3000
/** Suffix of the file a copy writes before it is moved into place. */
export const PART_SUFFIX = '.fuyplex-part'

/** Message for errors thrown by fs or SFTP. */
function describe(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown }
  if (e?.code === 'ENOENT' || e?.code === 2) return 'Not found'
  if (e?.code === 'EACCES' || e?.code === 'EPERM' || e?.code === 3) return 'Permission denied'
  if (e?.code === 'ENOSPC') return 'Disk is full'
  const msg = typeof e?.message === 'string' ? e.message : String(err)
  return /no such file/i.test(msg) ? 'Not found' : msg
}

class ExistsError extends Error {}

export function directionOf(from: string | null, to: string | null): TransferDirection {
  if (from === null && to !== null) return 'upload'
  if (from !== null && to === null) return 'download'
  return 'copy'
}

/** SFTP sessions a transfer depends on. */
const sessionsOf = (t: TransferInfo): string[] =>
  [t.from, t.to].filter((s): s is string => s !== null)

/** Resolves when `p` settles or after `ms`, whichever comes first. */
const withTimeout = (p: Promise<unknown>, ms: number): Promise<void> =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms)
    void p.finally(() => {
      clearTimeout(t)
      resolve()
    })
  })
class CancelledError extends Error {}

/**
 * Copies files and folders one at a time between two FileSystems. Existing targets
 * are never overwritten unless the user retries with overwrite. Every change is
 * reported through `emit` (progress at most every `progressMs`).
 */
/**
 * A name that came from the other side (a server listing, a remote path) as one safe
 * path segment on `dst`. A hostile server could send "..\\..\\Startup\\x.bat" or "../x";
 * separators, "." / "..", control characters and (on Windows) drive colons and reserved
 * device names are neutralised so nothing is written outside the chosen folder.
 */
export function safeSegment(name: string, dst: Pick<FileSystem, 'sep'>): string | null {
  // eslint-disable-next-line no-control-regex
  let n = name.replace(/[\\/\x00-\x1f]/g, '_')
  if (dst.sep === '\\') {
    n = n.replace(/[:*?"<>|]/g, '_').replace(/[. ]+$/, '')
    if (/^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\..*)?$/i.test(n))
      n = '_' + n
  }
  return n === '' || n === '.' || n === '..' ? null : n
}

export class TransferQueue {
  private items: Item[] = []
  private running: Item | null = null
  private idle: Array<() => void> = []
  private readonly now: () => number
  private readonly progressMs: number

  constructor(
    private readonly emit: (t: TransferInfo) => void,
    opts: {
      progressMs?: number
      now?: () => number
      isAlive?: (sessionId: string) => boolean
    } = {}
  ) {
    this.now = opts.now ?? Date.now
    this.progressMs = opts.progressMs ?? 200
    this.isAlive = opts.isAlive ?? (() => true)
  }

  private readonly isAlive: (sessionId: string) => boolean

  list(): TransferInfo[] {
    return this.items.map((i) => ({ ...i.info }))
  }

  add(job: TransferJob): TransferInfo {
    // The last part of the source path; a remote one may hold backslashes or worse.
    const name = safeSegment(job.src.basename(job.srcPath), job.dst) ?? 'download'
    const info: TransferInfo = {
      id: randomUUID(),
      owner: job.owner,
      from: job.from,
      to: job.to,
      direction: directionOf(job.from, job.to),
      name,
      source: job.srcPath,
      target: job.dst.join(job.dstDir, name),
      isDir: false,
      bytes: 0,
      total: null,
      status: 'queued',
      speed: 0,
      eta: null,
      error: null,
      errorCode: null
    }
    const item: Item = {
      info,
      job,
      overwrite: false,
      abort: null,
      ended: null,
      samples: [],
      lastEmit: 0
    }
    this.items.push(item)
    this.send(item)
    const queued = { ...info }
    this.pump()
    return queued
  }

  cancel(id: string): void {
    const item = this.items.find((i) => i.info.id === id)
    if (!item) return
    if (item.info.status === 'queued') {
      this.settle(item, 'cancelled', null)
      this.pump()
    } else if (item.info.status === 'running') item.abort?.abort()
  }

  /** A session closed: transfers using it fail with "Connection closed" (not "Cancelled"). */
  endSession(sessionId: string): void {
    for (const i of this.items) {
      if (!sessionsOf(i.info).includes(sessionId)) continue
      i.ended = 'Connection closed'
      if (i.info.status === 'queued') this.settle(i, 'failed', null)
      else if (i.info.status === 'running') i.abort?.abort()
    }
    this.pump()
  }

  /** Queues a failed or cancelled transfer again; `overwrite` replaces existing targets. */
  retry(id: string, overwrite: boolean): void {
    const item = this.items.find((i) => i.info.id === id)
    if (!item || (item.info.status !== 'failed' && item.info.status !== 'cancelled')) return
    // Its file systems belong to a closed session; they would never answer.
    if (!sessionsOf(item.info).every((s) => this.isAlive(s))) {
      item.ended = 'Not connected'
      this.settle(item, 'failed', null)
      return
    }
    item.ended = null
    Object.assign(item.info, {
      status: 'queued',
      bytes: 0,
      total: null,
      speed: 0,
      eta: null,
      error: null,
      errorCode: null
    })
    item.overwrite = overwrite
    item.samples = []
    this.send(item)
    this.pump()
  }

  /** Drops finished items, of one pane when given. */
  clearFinished(owner?: string): void {
    this.items = this.items.filter(
      (i) =>
        i.info.status === 'queued' ||
        i.info.status === 'running' ||
        (owner !== undefined && i.info.owner !== owner)
    )
  }

  /** Resolves when nothing is queued or running (tests and shutdown). */
  whenIdle(): Promise<void> {
    if (!this.running && !this.items.some((i) => i.info.status === 'queued')) {
      return Promise.resolve()
    }
    return new Promise((r) => this.idle.push(r))
  }

  private send(item: Item): void {
    item.lastEmit = this.now()
    this.emit({ ...item.info })
  }

  private settle(item: Item, status: 'done' | 'failed' | 'cancelled', err: unknown): void {
    item.info.status = status
    item.info.speed = 0
    item.info.eta = null
    if (status === 'failed') {
      item.info.errorCode = err instanceof ExistsError ? 'EXISTS' : null
      item.info.error =
        err instanceof ExistsError ? 'Already exists' : (item.ended ?? describe(err))
    }
    this.send(item)
  }

  private pump(): void {
    if (this.running) return
    const next = this.items.find((i) => i.info.status === 'queued')
    if (!next) {
      for (const r of this.idle.splice(0)) r()
      return
    }
    this.running = next
    next.info.status = 'running'
    next.abort = new AbortController()
    this.send(next)
    void this.run(next)
      .then(
        () => this.settle(next, 'done', null),
        (err: unknown) => {
          const cancelled =
            !next.ended && (err instanceof CancelledError || next.abort?.signal.aborted)
          this.settle(next, cancelled ? 'cancelled' : 'failed', err)
        }
      )
      .finally(() => {
        next.abort = null
        this.running = null
        this.pump()
      })
  }

  private async run(item: Item): Promise<void> {
    const { src, dst, srcPath } = item.job
    const target = item.info.target
    const st = await src.stat(srcPath)
    if (!st) throw Object.assign(new Error('Not found'), { code: 'ENOENT' })
    const existing = await dst.stat(target)
    if (existing && !item.overwrite) throw new ExistsError()
    if (st.kind !== 'dir') {
      item.info.total = st.size
      this.send(item)
      await this.copyFile(item, srcPath, target)
      return
    }
    item.info.isDir = true
    this.send(item)
    // Measure first so progress and time left cover the whole folder.
    const files: Array<[string, string, number]> = []
    const dirs: string[] = []
    const walk = async (from: string, to: string, depth: number): Promise<void> => {
      if (depth > MAX_DEPTH) throw new Error('Folders are nested too deeply')
      dirs.push(to)
      for (const e of await src.list(from)) {
        this.checkAbort(item)
        // Links to folders (and junctions) are skipped: they can loop or leave the folder.
        if ((e.kind === 'dir' && e.link) || e.kind === 'link') continue
        const seg = safeSegment(e.name, dst)
        if (seg === null) continue
        const a = src.join(from, e.name)
        const b = dst.join(to, seg)
        if (e.kind === 'dir') await walk(a, b, depth + 1)
        else files.push([a, b, e.size])
      }
    }
    await walk(srcPath, target, 0)
    item.info.total = files.reduce((n, f) => n + f[2], 0)
    this.send(item)
    for (const d of dirs) {
      if (!(await dst.stat(d))) await dst.mkdir(d)
    }
    for (const [a, b] of files) await this.copyFile(item, a, b)
  }

  private checkAbort(item: Item): void {
    if (item.abort?.signal.aborted) throw new CancelledError()
  }

  /**
   * Copies into `to + PART_SUFFIX`, then moves it into place. A failed or cancelled
   * copy therefore never touches an existing target, and a target that appeared
   * meanwhile is never replaced unless the user chose to overwrite.
   */
  private async copyFile(item: Item, from: string, to: string): Promise<void> {
    this.checkAbort(item)
    const { src, dst } = item.job
    const part = to + PART_SUFFIX
    // A leftover from an earlier crash is ours (the suffix is Fuyplex's).
    await dst.removeFile(part).catch(() => {})
    const counter = new Transform({
      transform: (chunk: Buffer, _enc, cb) => {
        this.progress(item, chunk.length)
        cb(null, chunk)
      }
    })
    try {
      // Overwriting keeps the target's permissions (a 0600 secret stays 0600).
      const old = item.overwrite ? await dst.stat(to) : null
      const mode = old?.perm
      await pipeline(
        src.readStream(from),
        counter,
        dst.writeStream(part, { exclusive: true, mode }),
        {
          signal: item.abort!.signal
        }
      )
      if (await dst.stat(to)) {
        if (!item.overwrite) throw new ExistsError()
        // The old file stays until the new one is in place.
        await dst.replace(part, to)
      } else {
        await dst.rename(part, to)
      }
    } catch (err) {
      // On a closed session the channel never answers; leave the part file alone.
      if (!item.ended)
        await withTimeout(
          dst.removeFile(part).catch(() => {}),
          CLEANUP_MS
        )
      if (err instanceof ExistsError) throw err
      throw item.abort?.signal.aborted && !item.ended ? new CancelledError() : err
    }
  }

  private progress(item: Item, n: number): void {
    const t = this.now()
    item.info.bytes += n
    item.samples.push([t, item.info.bytes])
    while (item.samples.length > 2 && t - item.samples[0][0] > SPEED_WINDOW_MS) {
      item.samples.shift()
    }
    const [t0, b0] = item.samples[0]
    const dt = (t - t0) / 1000
    item.info.speed = dt > 0 ? Math.round((item.info.bytes - b0) / dt) : 0
    const total = item.info.total
    item.info.eta =
      item.info.speed > 0 && total !== null
        ? Math.max(0, Math.round((total - item.info.bytes) / item.info.speed))
        : null
    if (t - item.lastEmit >= this.progressMs) this.send(item)
  }
}
