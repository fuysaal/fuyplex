import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { localFs } from '../../src/main/sftp/localFs'
import { PART_SUFFIX, RESUME_BACK, TransferQueue } from '../../src/main/sftp/transfers'
import type { FileSystem } from '../../src/main/sftp/fsTypes'
import type { TransferInfo } from '../../src/shared/sftp'

let root: string
let src: string
let dst: string
let events: TransferInfo[]
let q: TransferQueue

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-xfer-'))
  src = path.join(root, 'src')
  dst = path.join(root, 'dst')
  fs.mkdirSync(src)
  fs.mkdirSync(dst)
  events = []
  q = new TransferQueue((t) => events.push(t), { progressMs: 0 })
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const job = (
  name: string,
  over: Partial<{ src: FileSystem; dst: FileSystem }> = {}
): Parameters<TransferQueue['add']>[0] => ({
  owner: 'pane',
  from: null,
  to: 's1',
  src: over.src ?? localFs,
  srcPath: path.join(src, name),
  dst: over.dst ?? localFs,
  dstDir: dst
})

test('copies a file and reports progress up to done', async () => {
  fs.writeFileSync(path.join(src, 'a.bin'), Buffer.alloc(200_000, 7))
  const t = q.add(job('a.bin'))
  expect(t).toMatchObject({ status: 'queued', name: 'a.bin', target: path.join(dst, 'a.bin') })
  await q.whenIdle()
  const last = q.list()[0]
  expect(last).toMatchObject({ status: 'done', bytes: 200_000, total: 200_000, error: null })
  expect(fs.readFileSync(path.join(dst, 'a.bin')).equals(Buffer.alloc(200_000, 7))).toBe(true)
  expect(events.some((e) => e.status === 'running')).toBe(true)
})

test('copies a folder with nested and empty folders', async () => {
  fs.mkdirSync(path.join(src, 'proj', 'sub', 'deep'), { recursive: true })
  fs.mkdirSync(path.join(src, 'proj', 'empty'))
  fs.writeFileSync(path.join(src, 'proj', 'x.txt'), 'xx')
  fs.writeFileSync(path.join(src, 'proj', 'sub', 'deep', 'y.txt'), 'yyy')
  q.add(job('proj'))
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'done', isDir: true, bytes: 5, total: 5 })
  expect(fs.readFileSync(path.join(dst, 'proj', 'sub', 'deep', 'y.txt'), 'utf8')).toBe('yyy')
  expect(fs.existsSync(path.join(dst, 'proj', 'empty'))).toBe(true)
})

test('an existing target is never overwritten without asking; retry can overwrite', async () => {
  fs.writeFileSync(path.join(src, 'a.txt'), 'new')
  fs.writeFileSync(path.join(dst, 'a.txt'), 'old')
  const t = q.add(job('a.txt'))
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'failed', errorCode: 'EXISTS' })
  expect(fs.readFileSync(path.join(dst, 'a.txt'), 'utf8')).toBe('old')
  q.retry(t.id, true)
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'done', errorCode: null })
  expect(fs.readFileSync(path.join(dst, 'a.txt'), 'utf8')).toBe('new')
})

test('a missing source fails with a readable reason', async () => {
  q.add(job('ghost.txt'))
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'failed', errorCode: null })
  expect(q.list()[0].error).toMatch(/not found/i)
})

/** Source whose stream never ends on its own, so the copy can be cancelled mid-way. */
const slowFs: FileSystem = {
  ...localFs,
  stat: async () => ({ kind: 'file', size: 1_000_000 }),
  readStream: () =>
    new Readable({
      read() {
        setTimeout(() => this.push(Buffer.alloc(1000)), 5)
      }
    })
}

test('cancel stops a running copy, removes the partial file and runs the next one', async () => {
  fs.writeFileSync(path.join(src, 'b.txt'), 'b')
  const slow = q.add(job('big.bin', { src: slowFs }))
  const next = q.add(job('b.txt'))
  await expect.poll(() => q.list()[0].bytes, { timeout: 5000 }).toBeGreaterThan(0)
  expect(q.list()[1].status).toBe('queued')
  q.cancel(slow.id)
  await q.whenIdle()
  expect(q.list().find((t) => t.id === slow.id)).toMatchObject({ status: 'cancelled' })
  expect(fs.existsSync(path.join(dst, 'big.bin'))).toBe(false)
  expect(q.list().find((t) => t.id === next.id)).toMatchObject({ status: 'done' })
})

test('speed and time left are reported while running', async () => {
  let now = 0
  const timed = new TransferQueue((t) => events.push(t), { progressMs: 0, now: () => now })
  const tick = setInterval(() => (now += 100), 1)
  const t = timed.add(job('big.bin', { src: slowFs }))
  await expect
    .poll(() => events.filter((e) => e.speed > 0).length, { timeout: 5000 })
    .toBeGreaterThan(0)
  const e = events.filter((x) => x.speed > 0).pop()!
  expect(e.eta).not.toBeNull()
  timed.cancel(t.id)
  await timed.whenIdle()
  clearInterval(tick)
})

test('clearFinished drops done, failed and cancelled items only', async () => {
  fs.writeFileSync(path.join(src, 'a.txt'), 'a')
  q.add(job('a.txt'))
  q.add(job('ghost'))
  await q.whenIdle()
  q.clearFinished()
  expect(q.list()).toEqual([])
})

test('cancelling an overwrite keeps the original file', async () => {
  fs.writeFileSync(path.join(dst, 'big.bin'), 'original')
  const t = q.add(job('big.bin', { src: slowFs }))
  await q.whenIdle()
  expect(q.list()[0].errorCode).toBe('EXISTS')
  q.retry(t.id, true)
  await expect.poll(() => q.list()[0].bytes, { timeout: 5000 }).toBeGreaterThan(0)
  q.cancel(t.id)
  await q.whenIdle()
  expect(fs.readFileSync(path.join(dst, 'big.bin'), 'utf8')).toBe('original')
  expect(fs.readdirSync(dst)).toEqual(['big.bin'])
})

test('a file that appears after the check is still not overwritten', async () => {
  fs.writeFileSync(path.join(src, 'a.txt'), 'new')
  fs.writeFileSync(path.join(dst, 'a.txt'), 'old')
  let first = true
  // The first existence check misses the file, as if it was created a moment later.
  const racy: FileSystem = {
    ...localFs,
    stat: async (p) => {
      if (first && p.endsWith('a.txt')) {
        first = false
        return null
      }
      return localFs.stat(p)
    }
  }
  q.add(job('a.txt', { dst: racy }))
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'failed', errorCode: 'EXISTS' })
  expect(fs.readFileSync(path.join(dst, 'a.txt'), 'utf8')).toBe('old')
})

test('folder copies skip links and junctions instead of following them', async () => {
  fs.mkdirSync(path.join(src, 'proj', 'real'), { recursive: true })
  fs.writeFileSync(path.join(src, 'proj', 'real', 'f.txt'), 'f')
  // Points back at its parent: following it would never end.
  fs.symlinkSync(path.join(src, 'proj'), path.join(src, 'proj', 'loop'), 'junction')
  q.add(job('proj'))
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'done', bytes: 1 })
  expect(fs.readdirSync(path.join(dst, 'proj')).sort()).toEqual(['real'])
})

test('a closed session fails its transfers as "Connection closed" and the queue moves on', async () => {
  fs.writeFileSync(path.join(src, 'b.txt'), 'b')
  const slow = q.add(job('big.bin', { src: slowFs }))
  const waiting = q.add({ ...job('b.txt'), from: 's1', to: null })
  const other = q.add({ ...job('b.txt'), to: 's2', dstDir: src + '-copy' })
  fs.mkdirSync(src + '-copy')
  await expect.poll(() => q.list()[0].bytes, { timeout: 5000 }).toBeGreaterThan(0)
  q.endSession('s1')
  await q.whenIdle()
  const by = (id: string): TransferInfo => q.list().find((t) => t.id === id)!
  expect(by(slow.id)).toMatchObject({ status: 'failed', error: 'Connection closed' })
  expect(by(waiting.id)).toMatchObject({ status: 'failed', error: 'Connection closed' })
  expect(by(other.id)).toMatchObject({ status: 'done' })
})

test('retry of a transfer whose session is gone fails at once', async () => {
  const alive = new Set(['s1'])
  const lq = new TransferQueue(() => {}, { progressMs: 0, isAlive: (s) => alive.has(s) })
  const t = lq.add(job('ghost'))
  await lq.whenIdle()
  alive.clear()
  lq.retry(t.id, false)
  await lq.whenIdle()
  expect(lq.list()[0]).toMatchObject({ status: 'failed', error: 'Not connected' })
})

test('direction follows the two sides', () => {
  const at = (from: string | null, to: string | null): string =>
    q.add({ ...job('x'), from, to }).direction
  expect(at(null, 's1')).toBe('upload')
  expect(at('s1', null)).toBe('download')
  expect(at('s1', 's2')).toBe('copy')
  expect(at(null, null)).toBe('copy')
})

test('server-to-server retry needs both sessions alive', async () => {
  const alive = new Set(['a', 'b'])
  const lq = new TransferQueue(() => {}, { progressMs: 0, isAlive: (s) => alive.has(s) })
  const t = lq.add({ ...job('ghost'), from: 'a', to: 'b' })
  await lq.whenIdle()
  alive.delete('a')
  lq.retry(t.id, false)
  await lq.whenIdle()
  expect(lq.list()[0]).toMatchObject({ status: 'failed', error: 'Not connected' })
})

test("clearFinished with an owner keeps other panes' items", async () => {
  const mine = q.add({ ...job('ghost'), owner: 'p1' })
  const theirs = q.add({ ...job('ghost'), owner: 'p2' })
  await q.whenIdle()
  q.clearFinished('p1')
  expect(q.list().map((t) => t.id)).toEqual([theirs.id])
  expect(mine.owner).toBe('p1')
})

test('cancelling the only queued item resolves whenIdle', async () => {
  const t = q.add(job('big.bin', { src: slowFs }))
  const queued = q.add(job('big.bin', { src: slowFs }))
  q.cancel(queued.id)
  q.cancel(t.id)
  await q.whenIdle()
  expect(q.list().map((x) => x.status)).toEqual(['cancelled', 'cancelled'])
})

/** A server that sends hostile names in a folder listing (path traversal attempts). */
function hostileRemote(names: string[]): FileSystem {
  const posix = path.posix
  return {
    sep: '/',
    join: (d, n) => posix.join(d, n),
    basename: (p) => posix.basename(p),
    list: async (dir) =>
      dir === '/srv/pkg'
        ? names.map((name) => ({ name, kind: 'file' as const, size: 4, mtime: 0 }))
        : [],
    stat: async (p) =>
      p === '/srv/pkg' ? { kind: 'dir' as const, size: 0 } : { kind: 'file' as const, size: 4 },
    regularSize: async () => null,
    mkdir: async () => {},
    readStream: () => Readable.from([Buffer.from('pwnd')]),
    writeStream: () => {
      throw new Error('read-only')
    },
    removeFile: async () => {},
    rename: async () => {},
    replace: async () => {}
  }
}

test('a hostile server cannot write outside the target folder (../, ..\\, absolute, drive, reserved names)', async () => {
  const evil = [
    '..\\..\\escaped-1.txt',
    '../../escaped-2.txt',
    'C:\\escaped-3.txt',
    '\\\\?\\C:\\escaped-4.txt',
    'sub\\..\\..\\escaped-5.txt',
    'ok.txt',
    'CON',
    'nul.txt',
    'trail. '
  ]
  q.add({
    owner: 'pane',
    from: 's',
    to: null,
    src: hostileRemote(evil),
    srcPath: '/srv/pkg',
    dst: localFs,
    dstDir: dst
  })
  await q.whenIdle()
  const escaped = (dir: string): string[] =>
    fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith('escaped')) : []
  expect(escaped(root)).toEqual([])
  expect(escaped(path.dirname(root))).toEqual([])
  expect(fs.existsSync('C:\\escaped-3.txt')).toBe(false)
  const inside = fs.readdirSync(path.join(dst, 'pkg'))
  expect(inside).toContain('ok.txt')
  // Every file that was written stays inside dst\pkg.
  for (const n of inside)
    expect(path.resolve(dst, 'pkg', n).startsWith(path.join(dst, 'pkg'))).toBe(true)
})

test('a remote file name with backslashes is not a local path', async () => {
  q.add({
    owner: 'pane',
    from: 's',
    to: null,
    src: hostileRemote([]),
    srcPath: '/srv/..\\..\\escaped-6.txt',
    dst: localFs,
    dstDir: dst
  })
  await q.whenIdle()
  expect(fs.readdirSync(root).filter((n) => n.startsWith('escaped'))).toEqual([])
  expect(fs.readdirSync(path.dirname(root)).filter((n) => n.startsWith('escaped'))).toEqual([])
})

/** Local files behind a connection that breaks once, after `at` bytes of one file. */
function breaking(at: number, only?: string): { fs: FileSystem; starts: number[] } {
  let broken = false
  const starts: number[] = []
  return {
    starts,
    fs: {
      ...localFs,
      readStream: (p, o) => {
        starts.push(o?.start ?? 0)
        const s = localFs.readStream(p, o)
        if (broken || (only !== undefined && path.basename(p) !== only)) return s
        return Readable.from(
          (async function* () {
            let n = 0
            for await (const c of s) {
              yield c
              n += (c as Buffer).length
              if (n < at) continue
              broken = true
              // Lets the bytes that were read reach the disk first.
              await new Promise((r) => setTimeout(r, 100))
              throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })
            }
          })()
        )
      }
    }
  }
}
const MB = 1024 * 1024
const partOf = (name: string): string => path.join(dst, name + PART_SUFFIX)

test('a copy whose connection broke continues where it stopped', async () => {
  const data = randomBytes(8 * MB + 77)
  fs.writeFileSync(path.join(src, 'big.bin'), data)
  const b = breaking(5 * MB)
  const t = q.add(job('big.bin', { src: b.fs }))
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'failed', resumable: true })
  const kept = fs.statSync(partOf('big.bin')).size
  expect(kept).toBeGreaterThan(RESUME_BACK)
  q.retry(t.id, false)
  await q.whenIdle()
  expect(b.starts).toEqual([0, kept - RESUME_BACK])
  expect(q.list()[0]).toMatchObject({ status: 'done', bytes: data.length, resumable: false })
  expect(fs.readFileSync(path.join(dst, 'big.bin')).equals(data)).toBe(true)
  expect(fs.existsSync(partOf('big.bin'))).toBe(false)
})

test('a source that changed since is copied from the start', async () => {
  fs.writeFileSync(path.join(src, 'big.bin'), randomBytes(8 * MB))
  const b = breaking(5 * MB)
  const t = q.add(job('big.bin', { src: b.fs }))
  await q.whenIdle()
  const next = randomBytes(8 * MB)
  fs.writeFileSync(path.join(src, 'big.bin'), next)
  fs.utimesSync(path.join(src, 'big.bin'), new Date(), new Date(Date.now() + 60_000))
  q.retry(t.id, false)
  await q.whenIdle()
  expect(b.starts).toEqual([0, 0])
  expect(fs.readFileSync(path.join(dst, 'big.bin')).equals(next)).toBe(true)
})

test('a small rest is not worth keeping, and other errors keep nothing', async () => {
  fs.writeFileSync(path.join(src, 'small.bin'), randomBytes(MB))
  q.add(job('small.bin', { src: breaking(MB / 2).fs }))
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'failed', resumable: false })
  expect(fs.readdirSync(dst)).toEqual([])
})

test('dropping a broken transfer from the list deletes its part file', async () => {
  fs.writeFileSync(path.join(src, 'big.bin'), randomBytes(8 * MB))
  q.add(job('big.bin', { src: breaking(5 * MB).fs }))
  await q.whenIdle()
  expect(fs.existsSync(partOf('big.bin'))).toBe(true)
  q.clearFinished('pane')
  await expect.poll(() => fs.existsSync(partOf('big.bin'))).toBe(false)
})

test('closing the pane deletes the part file, of a waiting and of a running copy', async () => {
  fs.writeFileSync(path.join(src, 'big.bin'), randomBytes(8 * MB))
  q.add(job('big.bin', { src: breaking(5 * MB).fs }))
  await q.whenIdle()
  await q.abandon('pane')
  expect(fs.readdirSync(dst)).toEqual([])
  q.add(job('slow.bin', { src: slowFs }))
  await expect.poll(() => q.list()[0].bytes).toBeGreaterThan(0)
  await q.abandon('pane')
  expect(fs.readdirSync(dst)).toEqual([])
  expect(q.list()).toEqual([])
})

test('a folder copy that broke does not copy its finished files again', async () => {
  fs.mkdirSync(path.join(src, 'proj'))
  fs.writeFileSync(path.join(src, 'proj', 'a.txt'), 'aaa')
  fs.writeFileSync(path.join(src, 'proj', 'b.bin'), randomBytes(MB))
  const b = breaking(MB / 2, 'b.bin')
  const t = q.add(job('proj', { src: b.fs }))
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'failed', resumable: true })
  q.retry(t.id, false)
  await q.whenIdle()
  expect(q.list()[0]).toMatchObject({ status: 'done', bytes: MB + 3, total: MB + 3 })
  // a.txt once, b.bin twice.
  expect(b.starts).toHaveLength(3)
  expect(fs.readdirSync(path.join(dst, 'proj')).sort()).toEqual(['a.txt', 'b.bin'])
})
