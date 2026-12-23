import { randomUUID } from 'node:crypto'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { TransferDirection, TransferInfo } from '../../shared/sftp'
import { CHUNK, DEPTH } from './fastStreams'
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

/** What a source file looked like; a changed one is copied from the start. */
interface Stamp {
  size: number
  /** Missing when it cannot be trusted; such a file is never continued or skipped. */
  mtime?: number
}

/** A half-written part file a retry can continue. */
interface Part extends Stamp {
  from: string
  path: string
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
  part: Part | null
  /** Part file being written right now. */
  writing: string | null
  /** Its pane was closed: nothing is kept for a retry. */
  gone: boolean
  /** Called once a stopped transfer has cleaned up. */
  onStopped: (() => void) | null
  /** Folder copy: this transfer created the target folder, so it is not "already there". */
  madeRoot: boolean
  /** Folder copy: files already in place (target path → source stamp). */
  copied: Map<string, Stamp>
}

/** Speed is averaged over this window. */
const SPEED_WINDOW_MS = 3000
/** Folder copies stop here instead of recursing without end. */
const MAX_DEPTH = 64
/** Cleanup of a partial file never holds up the queue longer than this. */
const CLEANUP_MS = 3000
/** Suffix of the file a copy writes before it is moved into place. */
export const PART_SUFFIX = '.fuyplex-part'
/**
 * Writes to a server are answered out of order, so the end of a part file may have
 * holes as wide as everything in flight. A resumed copy steps back twice that far.
 */
export const RESUME_BACK = 2 * CHUNK * DEPTH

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

/** The connection broke (as opposed to a full disk, a refusal, a missing file). */
function isConnectionError(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown }
  // SFTP NO_CONNECTION and CONNECTION_LOST.
  if (e?.code === 6 || e?.code === 7) return true
  if (typeof e?.code === 'string' && /^(ECONN|ENET|EHOST|ETIMEDOUT|EPIPE)/.test(e.code)) return true
  return (
    typeof e?.message === 'string' &&
    /^NOT_READY$|no response from server|connection (lost|closed|reset)|not connected/i.test(
      e.message
    )
  )
}

const sameStamp = (a: Stamp, b: Stamp): boolean =>
  a.mtime !== undefined && a.size === b.size && a.mtime === b.mtime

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
      /** An open session to the same place as a closed one. */
      revive?: (sessionId: string) => { id: string; fs: FileSystem } | null
    } = {}
  ) {
    this.now = opts.now ?? Date.now
    this.progressMs = opts.progressMs ?? 200
    this.isAlive = opts.isAlive ?? (() => true)
    this.revive = opts.revive ?? (() => null)
  }

  private readonly isAlive: (sessionId: string) => boolean
  private readonly revive: (sessionId: string) => { id: string; fs: FileSystem } | null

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
      errorCode: null,
      resumable: false
    }
    const item: Item = {
      info,
      job,
      overwrite: false,
      abort: null,
      ended: null,
      samples: [],
      lastEmit: 0,
      part: null,
      writing: null,
      gone: false,
      onStopped: null,
      madeRoot: false,
      copied: new Map()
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

  /** Points a transfer whose session closed at a new session to the same place. */
  private reconnect(item: Item): boolean {
    const { info, job } = item
    const from = info.from === null || this.isAlive(info.from) ? null : this.revive(info.from)
    const to = info.to === null || this.isAlive(info.to) ? null : this.revive(info.to)
    if (info.from !== null && !this.isAlive(info.from) && !from) return false
    if (info.to !== null && !this.isAlive(info.to) && !to) return false
    if (from) {
      info.from = from.id
      job.src = from.fs
    }
    if (to) {
      info.to = to.id
      job.dst = to.fs
    }
    return true
  }

  /**
   * Queues a failed or cancelled transfer again; it continues where it stopped when it
   * can. `overwrite` replaces existing targets, and stays chosen for later retries.
   */
  retry(id: string, overwrite: boolean): void {
    const item = this.items.find((i) => i.info.id === id)
    if (!item || (item.info.status !== 'failed' && item.info.status !== 'cancelled')) return
    // Its file systems belong to a closed session; they would never answer.
    if (!this.reconnect(item)) {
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
      errorCode: null,
      resumable: false
    })
    item.overwrite ||= overwrite
    item.samples = []
    this.send(item)
    this.pump()
  }

  /** Drops finished items, of one pane when given, and the part files they left. */
  clearFinished(owner?: string): void {
    const dropped = this.items.filter(
      (i) =>
        i.info.status !== 'queued' &&
        i.info.status !== 'running' &&
        (owner === undefined || i.info.owner === owner)
    )
    this.items = this.items.filter((i) => !dropped.includes(i))
    for (const i of dropped) void this.dropPart(i)
  }

  /**
   * The pane is gone, so nobody can resume its transfers: those that use a session
   * stop and leave no part file (copies within this PC finish). Resolves when the
   * part files are gone, or after a few seconds.
   */
  abandon(owner: string): Promise<void> {
    return this.stopFor((i) => i.info.owner === owner)
  }

  /** Same for every transfer of a session that is closed for good. */
  abandonSession(sessionId: string): Promise<void> {
    return this.stopFor((i) => sessionsOf(i.info).includes(sessionId))
  }

  private stopFor(match: (i: Item) => boolean): Promise<void> {
    const cleaned: Promise<void>[] = []
    for (const i of this.items.filter((x) => sessionsOf(x.info).length > 0 && match(x))) {
      i.gone = true
      if (i.info.status === 'running') {
        cleaned.push(new Promise((r) => (i.onStopped = r)))
        i.abort?.abort()
        continue
      }
      if (i.info.status === 'queued') this.settle(i, 'cancelled', null)
      this.items = this.items.filter((x) => x !== i)
      cleaned.push(this.dropPart(i))
    }
    this.pump()
    return withTimeout(Promise.all(cleaned), CLEANUP_MS)
  }

  /** Deletes the part file a transfer kept, when its side can still be reached. */
  private async dropPart(item: Item): Promise<void> {
    const part = item.part
    item.part = null
    if (!part) return
    const { to } = item.info
    const fs = to === null || this.isAlive(to) ? item.job.dst : this.revive(to)?.fs
    // Another copy to the same place may be writing it now.
    const inUse = this.items.some(
      (i) => i !== item && (i.part?.path === part.path || i.writing === part.path)
    )
    if (fs && !inUse) await fs.removeFile(part.path).catch(() => {})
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
    item.info.resumable = status !== 'done' && (item.part !== null || item.copied.size > 0)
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
        if (next.gone) this.items = this.items.filter((i) => i !== next)
        next.onStopped?.()
        this.pump()
      })
  }

  private async run(item: Item): Promise<void> {
    const { src, dst, srcPath } = item.job
    const target = item.info.target
    const st = await src.stat(srcPath)
    if (!st) throw Object.assign(new Error('Not found'), { code: 'ENOENT' })
    const existing = await dst.stat(target)
    if (existing && !item.overwrite && !item.madeRoot) throw new ExistsError()
    if (st.kind !== 'dir') {
      item.info.total = st.size
      this.send(item)
      await this.copyFile(item, srcPath, target, { size: st.size, mtime: st.mtime })
      return
    }
    item.info.isDir = true
    this.send(item)
    // Measure first so progress and time left cover the whole folder.
    const files: Array<[string, string, Stamp]> = []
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
        // The listing dates the link, not the file it points to.
        else files.push([a, b, e.link ? { size: e.size } : { size: e.size, mtime: e.mtime }])
      }
    }
    await walk(srcPath, target, 0)
    item.info.total = files.reduce((n, f) => n + f[2].size, 0)
    this.send(item)
    for (const d of dirs) {
      if (await dst.stat(d)) continue
      await dst.mkdir(d)
      if (d === target) item.madeRoot = true
    }
    for (const [a, b, stamp] of files) {
      const before = item.copied.get(b)
      if (before && sameStamp(before, stamp) && (await dst.regularSize(b)) === stamp.size) {
        this.checkAbort(item)
        this.skip(item, stamp.size)
        continue
      }
      // A file this transfer copied earlier may be replaced; anyone else's may not.
      await this.copyFile(item, a, b, stamp, before !== undefined)
      item.copied.set(b, stamp)
    }
  }

  private checkAbort(item: Item): void {
    if (item.abort?.signal.aborted) throw new CancelledError()
  }

  /**
   * Copies into `to + PART_SUFFIX`, then moves it into place. A failed or cancelled
   * copy therefore never touches an existing target, and a target that appeared
   * meanwhile is never replaced unless the user chose to overwrite. When the connection
   * breaks the part file stays, and a retry continues it.
   */
  private async copyFile(
    item: Item,
    from: string,
    to: string,
    stamp: Stamp,
    ours = false
  ): Promise<void> {
    this.checkAbort(item)
    const { src, dst } = item.job
    const part = to + PART_SUFFIX
    const replace = item.overwrite || ours
    let start = await this.resumeAt(item, from, part, stamp)
    // From here the part file is this copy's: no other transfer may continue or delete it.
    for (const i of this.items) {
      if (i.part?.path !== part) continue
      i.part = null
      if (i === item) continue
      i.info.resumable = i.copied.size > 0
      this.send(i)
    }
    item.writing = part
    try {
      const old = replace ? await dst.stat(to) : null
      for (;;) {
        const base = item.info.bytes
        const before = start > 0 ? await src.stat(from) : null
        if (start > 0) this.skip(item, start)
        // A leftover from an earlier crash is ours (the suffix is Fuyplex's).
        else await dst.removeFile(part).catch(() => {})
        const counter = new Transform({
          transform: (chunk: Buffer, _enc, cb) => {
            this.progress(item, chunk.length)
            cb(null, chunk)
          }
        })
        await pipeline(
          src.readStream(from, { start }),
          counter,
          // Overwriting keeps the target's permissions (a 0600 secret stays 0600).
          dst.writeStream(part, start > 0 ? { start } : { exclusive: true, mode: old?.perm }),
          { signal: item.abort!.signal }
        )
        if (start === 0) break
        // Two halves of different versions must never become one file.
        const after = await src.stat(from)
        const whole = after !== null && (await dst.regularSize(part)) === after.size
        if (before && after && whole && sameStamp(before, stamp) && sameStamp(before, after)) break
        this.checkAbort(item)
        start = 0
        item.info.bytes = base
        item.samples = []
      }
      if (await dst.stat(to)) {
        if (!replace) throw new ExistsError()
        // The old file stays until the new one is in place.
        await dst.replace(part, to)
      } else {
        await dst.rename(part, to)
      }
    } catch (err) {
      const cancelled = item.abort!.signal.aborted && !item.ended
      if (!(await this.keepPart(item, { from, path: part, ...stamp }, err))) {
        // On a closed session the channel never answers: this gives up after a while.
        const reachable = item.info.to === null || this.isAlive(item.info.to)
        if (reachable) {
          await withTimeout(
            dst.removeFile(part).catch(() => {}),
            CLEANUP_MS
          )
        }
      }
      if (err instanceof ExistsError) throw err
      throw cancelled ? new CancelledError() : err
    } finally {
      item.writing = null
    }
  }

  /** Where to continue the part file kept by an earlier try; 0 to start over. */
  private async resumeAt(item: Item, from: string, part: string, stamp: Stamp): Promise<number> {
    const kept = item.part
    if (!kept || kept.path !== part || kept.from !== from || !sameStamp(kept, stamp)) return 0
    const size = await item.job.dst.regularSize(part)
    if (size === null || size > stamp.size) return 0
    return Math.max(0, size - RESUME_BACK)
  }

  /** Remembers the part file for a retry when the connection broke and it is worth it. */
  private async keepPart(item: Item, part: Part, err: unknown): Promise<boolean> {
    if (item.gone || err instanceof ExistsError || part.mtime === undefined) return false
    if (!item.ended && (item.abort!.signal.aborted || !isConnectionError(err))) return false
    const { to } = item.info
    if (to === null || this.isAlive(to)) {
      let size: number | null = null
      await withTimeout(
        item.job.dst
          .regularSize(part.path)
          .then((n) => (size = n))
          .catch(() => {}),
        CLEANUP_MS
      )
      if (size === null || size <= RESUME_BACK) return false
    } else if (part.size <= RESUME_BACK) return false
    // The pane may have closed while the size was read.
    if (item.gone) return false
    item.part = part
    return true
  }

  /** Counts bytes that are already in place, without calling them speed. */
  private skip(item: Item, n: number): void {
    item.info.bytes += n
    for (const s of item.samples) s[1] += n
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
