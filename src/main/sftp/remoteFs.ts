import path from 'node:path'
import { PassThrough } from 'node:stream'
import type { SFTPWrapper, Stats } from 'ssh2'
import type { EntryKind, FileEntry } from '../../shared/sftp'
import type { FileSystem } from './fsTypes'
import { parallelReadStream, parallelWriteStream } from './fastStreams'

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000
const S_IFREG = 0o100000

const kindOf = (mode: number): EntryKind =>
  (mode & S_IFMT) === S_IFDIR ? 'dir' : (mode & S_IFMT) === S_IFLNK ? 'link' : 'file'

const done = (fn: (cb: (err?: Error | null) => void) => void): Promise<void> =>
  new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())))

const call = <T>(fn: (cb: (err: Error | null | undefined, v: T) => void) => void): Promise<T> =>
  new Promise((resolve, reject) => fn((err, v) => (err ? reject(err) : resolve(v))))

/** Remote operations beyond what transfers need. */
export interface RemoteFs extends FileSystem {
  home(): Promise<string>
  /** Deletes a file, or a folder with everything in it. */
  remove(p: string): Promise<void>
  /**
   * Called when the session ends. ssh2 never answers requests made on a closed
   * channel, so from then on every call fails at once with NOT_READY.
   */
  markClosed(): void
}

const notReady = (): Error => new Error('NOT_READY')

/** A stream that fails right away (session already closed). */
function failedStream(): PassThrough {
  const s = new PassThrough()
  process.nextTick(() => s.destroy(notReady()))
  return s
}

export function remoteFs(raw: SFTPWrapper): RemoteFs {
  let closed = false
  // Every request goes through this proxy so none is sent on a closed channel.
  const sftp = new Proxy(raw, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver)
      if (typeof v !== 'function') return v
      return (...args: unknown[]) => {
        if (closed) {
          const cb = args[args.length - 1]
          if (typeof cb === 'function') return process.nextTick(() => cb(notReady()))
          throw notReady()
        }
        return v.apply(target, args)
      }
    }
  })
  const stat = (p: string): Promise<Stats> => call((cb) => sftp.stat(p, cb))

  const list = async (dir: string): Promise<FileEntry[]> => {
    const items = await call<Array<{ filename: string; attrs: Stats }>>((cb) =>
      sftp.readdir(dir, cb)
    )
    return Promise.all(
      items
        .filter((i) => i.filename !== '.' && i.filename !== '..')
        .map(async (i): Promise<FileEntry> => {
          let kind = kindOf(i.attrs.mode)
          let size = i.attrs.size
          const isLink = kind === 'link'
          if (isLink) {
            // Show where a link points: a link to a folder opens like a folder.
            try {
              const t = await stat(path.posix.join(dir, i.filename))
              kind = kindOf(t.mode) === 'dir' ? 'dir' : 'file'
              size = t.size
            } catch {
              /* dangling link stays a link */
            }
          }
          const entry: FileEntry = {
            name: i.filename,
            kind,
            size: kind === 'dir' ? 0 : size,
            mtime: i.attrs.mtime * 1000
          }
          if (isLink) entry.link = true
          return entry
        })
    )
  }

  const remove = async (p: string): Promise<void> => {
    const st = await call<Stats>((cb) => sftp.lstat(p, cb))
    if (kindOf(st.mode) !== 'dir') return done((cb) => sftp.unlink(p, cb))
    for (const e of await list(p)) {
      const child = path.posix.join(p, e.name)
      if (e.kind === 'dir') {
        // A link to a folder is removed as a link; its target is never touched.
        const own = await call<Stats>((cb) => sftp.lstat(child, cb))
        if (kindOf(own.mode) === 'dir') await remove(child)
        else await done((cb) => sftp.unlink(child, cb))
      } else {
        await done((cb) => sftp.unlink(child, cb))
      }
    }
    await done((cb) => sftp.rmdir(p, cb))
  }

  return {
    sep: '/',
    join: (dir, name) => path.posix.join(dir, name),
    basename: (p) => path.posix.basename(p),
    list,
    stat: async (p) => {
      try {
        const st = await stat(p)
        const kind = kindOf(st.mode)
        return {
          kind,
          size: kind === 'dir' ? 0 : st.size,
          mtime: st.mtime * 1000,
          perm: st.mode & 0o777
        }
      } catch {
        return null
      }
    },
    regularSize: async (p) => {
      try {
        const st = await call<Stats>((cb) => sftp.lstat(p, cb))
        return (st.mode & S_IFMT) === S_IFREG ? st.size : null
      } catch {
        return null
      }
    },
    // Explicit modes: ssh2 sends 0666 for files otherwise, and a server with umask 0 keeps it.
    mkdir: (p) => done((cb) => sftp.mkdir(p, { mode: 0o755 }, cb)),
    readStream: (p, opts) =>
      closed ? failedStream() : parallelReadStream(sftp, p, { start: opts?.start }),
    writeStream: (p, opts) =>
      closed
        ? failedStream()
        : parallelWriteStream(sftp, p, {
            flags: opts?.start !== undefined ? 'r+' : opts?.exclusive ? 'wx' : 'w',
            start: opts?.start,
            mode: (opts?.mode ?? 0o644) & 0o777
          }),
    removeFile: (p) => done((cb) => sftp.unlink(p, cb)),
    home: () => call((cb) => sftp.realpath('.', cb)),
    rename: (from, to) => done((cb) => sftp.rename(from, to, cb)),
    replace: async (from, to) => {
      // OpenSSH's posix-rename replaces in one step.
      try {
        await done((cb) => sftp.ext_openssh_rename(from, to, cb))
        return
      } catch (err) {
        if (closed) throw err
      }
      // Without it: move the old file aside, move the new one in, then drop the old one.
      const aside = `${to}.fuyplex-old`
      await done((cb) => sftp.rename(to, aside, cb))
      try {
        await done((cb) => sftp.rename(from, to, cb))
      } catch (err) {
        await done((cb) => sftp.rename(aside, to, cb)).catch(() => {})
        throw err
      }
      await done((cb) => sftp.unlink(aside, cb)).catch(() => {})
    },
    remove,
    markClosed: () => {
      closed = true
    }
  }
}
