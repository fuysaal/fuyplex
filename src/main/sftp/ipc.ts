import os from 'node:os'
import path from 'node:path'
import fsp from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { ipcMain, shell } from 'electron'
import { IPC } from '../../shared/ipc'
import { DRIVES, type FileEntry } from '../../shared/sftp'
import type { SshDeps, SshTarget } from '../sessions/ssh'
import { createSftpSession, sftpOverSession, type SftpSession } from './session'
import type { SFTPWrapper } from 'ssh2'
import type { SftpStatus } from '../../shared/sftp'
import { listDrives, localFs } from './localFs'
import { TransferQueue } from './transfers'
import { RemoteEdits } from './remoteEdit'
import type { FileSystem } from './fsTypes'

const MAX_PATH = 4096
const MAX_ITEMS = 1000
/** Windows OpenSSH logs in itself: time for passwords, PINs and a security-key touch. */
const SYSTEM_SFTP_START_MS = 180_000

/** Open SFTP sessions at most (terminal sessions have their own limit). */
export const MAX_SFTP_SESSIONS = 16
const MAX_PLACES = 200

const isObj = (p: unknown): p is Record<string, unknown> => typeof p === 'object' && p !== null
const isPath = (p: unknown): p is string =>
  typeof p === 'string' && p.length > 0 && p.length <= MAX_PATH && !p.includes('\0')
/** Absolute drive path; UNC paths (\\\\server\\share) are refused: they open SMB connections. */
const isLocalPath = (p: unknown): p is string =>
  isPath(p) && path.isAbsolute(p) && !p.startsWith('\\\\') && !p.startsWith('//')
const isRemotePath = (p: unknown): p is string => isPath(p) && p.startsWith('/')
const isName = (n: unknown): n is string =>
  typeof n === 'string' && n.trim() !== '' && n.length <= 255 && !/[\\/\0]/.test(n)

/** fs / SFTP error → error code the renderer can show. */
export function fsErrorCode(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown }
  if (e?.code === 'ENOENT' || e?.code === 2) return 'FS_NOT_FOUND'
  if (e?.code === 'EACCES' || e?.code === 'EPERM' || e?.code === 3) return 'FS_DENIED'
  if (e?.code === 'EEXIST') return 'FS_EXISTS'
  if (
    e instanceof Error &&
    ['NOT_READY', 'TOO_LARGE', 'FS_NOT_FOUND', 'OPEN_FAILED'].includes(e.message)
  )
    return e.message
  return 'FS_FAILED'
}

/** Runs a file operation; failures become FS_* codes (details go to the log). */
async function fsOp<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    const code = fsErrorCode(err)
    if (code === 'FS_FAILED') console.error('file operation failed', err)
    throw new Error(code, { cause: err })
  }
}

/** Open SFTP sessions and the shared transfer queue. */
export class SftpManager {
  private sessions = new Map<string, SftpSession>()
  /** Session id → the window it was opened in. */
  private owners = new Map<string, number>()
  /**
   * Session id → the place it reaches (server and login). Kept after it closes, so an
   * interrupted transfer can go on over a new session to the same place.
   */
  private places = new Map<string, string>()
  /** A closed pane's transfers deleting their part files; sessions stay open until then. */
  private leaving: Promise<void> | null = null
  private lastOwner = new Map<string, number | undefined>()
  readonly transfers: TransferQueue
  readonly edits: RemoteEdits

  constructor(
    private readonly send: (ch: string, payload: unknown, owner?: number) => void,
    openFile: (file: string) => Promise<void> = async () => {},
    private readonly owner: () => number | undefined = () => undefined
  ) {
    this.transfers = new TransferQueue((t) => send(IPC.transferUpdate, t), {
      isAlive: (id) => this.sessions.has(id),
      revive: (id) => this.samePlace(id)
    })
    this.edits = new RemoteEdits(
      (e) => this.tell(IPC.editStatus, e, this.owners.get(e.sessionId)),
      openFile
    )
  }

  open(target: SshTarget, deps: SshDeps, place?: string): string {
    return this.track(place, (report) => createSftpSession(target, deps, report))
  }

  /** A ready session of the same window to the place a closed one reached. */
  private samePlace(id: string): { id: string; fs: FileSystem } | null {
    const place = this.places.get(id)
    if (place === undefined) return null
    for (const [other, s] of [...this.sessions].reverse()) {
      if (this.places.get(other) !== place) continue
      if (this.owners.get(other) !== this.lastOwner.get(id)) continue
      try {
        return { id: other, fs: s.remote() }
      } catch {
        /* still logging in */
      }
    }
    return null
  }

  /** SFTP on an open terminal's connection. */
  openOver(sftp: () => Promise<SFTPWrapper>, startMs?: number, place?: string): string {
    return this.track(place, (report) => sftpOverSession(sftp, report, startMs))
  }

  private track(
    place: string | undefined,
    start: (report: (s: Omit<SftpStatus, 'id'>) => void) => SftpSession
  ): string {
    if (this.sessions.size >= MAX_SFTP_SESSIONS) throw new Error('SESSION_LIMIT')
    const id = randomUUID()
    const owner = this.owner()
    if (owner !== undefined) this.owners.set(id, owner)
    if (place !== undefined) {
      this.places.set(id, place)
      this.lastOwner.set(id, owner)
      // Old ids are only worth keeping for a while.
      if (this.places.size > MAX_PLACES) {
        for (const old of this.places.keys()) {
          if (this.sessions.has(old)) continue
          this.places.delete(old)
          this.lastOwner.delete(old)
          break
        }
      }
    }
    const s = start((st) => {
      if (st.state === 'closed') {
        this.sessions.delete(id)
        this.transfers.endSession(id)
        this.edits.endSession(id)
        this.owners.delete(id)
      }
      this.tell(IPC.sftpStatus, { id, ...st }, owner)
    })
    this.sessions.set(id, s)
    return id
  }

  get(id: unknown): SftpSession {
    const s = typeof id === 'string' ? this.sessions.get(id) : undefined
    if (!s) throw new Error('NOT_READY')
    return s
  }

  close(id: string): void {
    const s = this.sessions.get(id)
    if (this.leaving) void this.leaving.then(() => s?.close())
    else s?.close()
  }

  /** A file browser pane closed; its sessions are closed right after this. */
  paneClosed(owner: string): void {
    const p = Promise.all([this.leaving, this.transfers.abandon(owner)]).then(() => {
      if (this.leaving === p) this.leaving = null
    })
    this.leaving = p
  }

  /** Every session, or only those of one window. */
  closeAll(owner?: number): void {
    if (owner === undefined) this.edits.stopAll()
    for (const [id, s] of [...this.sessions])
      if (owner === undefined || this.owners.get(id) === owner) {
        // Nobody is left to resume these: no half-copied files stay on this PC.
        void this.transfers.abandonSession(id)
        s.close()
      }
  }

  private tell(ch: string, payload: unknown, owner?: number): void {
    if (owner === undefined) this.send(ch, payload)
    else this.send(ch, payload, owner)
  }
}

async function listLocal(p: string): Promise<FileEntry[]> {
  if (p === DRIVES) return listDrives().map((d) => ({ name: d, kind: 'dir', size: 0, mtime: 0 }))
  return localFs.list(p)
}

export function registerSftpIpc(opts: {
  sftp: SftpManager
  deps: SshDeps
  /** Saved SSH host → login details; throws INVALID_ARGS / NOT_SSH. */
  target(hostId: string): SshTarget
  /** SFTP opener of an open terminal session; throws NOT_SSH / NOT_READY. */
  terminalSftp(sessionId: string): () => Promise<SFTPWrapper>
  /** SFTP through Windows OpenSSH for hosts set to use it. */
  systemSftp?(t: SshTarget): Promise<SFTPWrapper>
  /** False while SFTP is switched off: a restored file tab then does not connect. */
  enabled?(): boolean
}): void {
  const { sftp } = opts

  ipcMain.handle(IPC.sftpOpen, (_e, p: unknown) => {
    if (!isObj(p)) throw new Error('INVALID_ARGS')
    if (opts.enabled && !opts.enabled()) throw new Error('FEATURE_OFF')
    if (typeof p.hostId === 'string' && p.sessionId === undefined) {
      const t = opts.target(p.hostId)
      // The address too: a host edited meanwhile is another place.
      const place = JSON.stringify([p.hostId, t.host, t.port, t.username])
      const viaOpenSsh = opts.systemSftp
      if (t.systemSsh && viaOpenSsh)
        return { id: sftp.openOver(() => viaOpenSsh(t), SYSTEM_SFTP_START_MS, place) }
      return { id: sftp.open(t, opts.deps, place) }
    }
    if (typeof p.sessionId === 'string' && p.hostId === undefined) {
      return { id: sftp.openOver(opts.terminalSftp(p.sessionId), undefined, `term:${p.sessionId}`) }
    }
    throw new Error('INVALID_ARGS')
  })
  ipcMain.on(IPC.sftpClose, (_e, p: unknown) => {
    if (isObj(p) && typeof p.id === 'string') sftp.close(p.id)
  })
  ipcMain.handle(IPC.sftpHome, (_e, p: unknown) => {
    if (!isObj(p)) throw new Error('INVALID_ARGS')
    return fsOp(() => sftp.get(p.id).remote().home())
  })
  ipcMain.handle(IPC.sftpList, (_e, p: unknown) => {
    if (!isObj(p) || !isRemotePath(p.path)) throw new Error('INVALID_ARGS')
    return fsOp(() =>
      sftp
        .get(p.id)
        .remote()
        .list(p.path as string)
    )
  })
  ipcMain.handle(IPC.sftpMkdir, (_e, p: unknown) => {
    if (!isObj(p) || !isRemotePath(p.dir) || !isName(p.name)) throw new Error('INVALID_ARGS')
    const r = sftp.get(p.id).remote()
    const target = r.join(p.dir as string, p.name as string)
    return fsOp(async () => {
      // SFTP reports an existing name only as a generic failure.
      if (await r.stat(target)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      await r.mkdir(target)
    })
  })
  ipcMain.handle(IPC.sftpRename, (_e, p: unknown) => {
    if (!isObj(p) || !isRemotePath(p.path) || !isName(p.name)) throw new Error('INVALID_ARGS')
    const r = sftp.get(p.id).remote()
    const from = p.path as string
    const to = r.join(path.posix.dirname(from), p.name as string)
    return fsOp(async () => {
      if (await r.stat(to)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      await r.rename(from, to)
    })
  })
  ipcMain.handle(IPC.sftpRemove, (_e, p: unknown) => {
    if (!isObj(p) || !Array.isArray(p.paths) || p.paths.length > MAX_ITEMS) {
      throw new Error('INVALID_ARGS')
    }
    if (!p.paths.every(isRemotePath)) throw new Error('INVALID_ARGS')
    const r = sftp.get(p.id).remote()
    return fsOp(async () => {
      for (const x of p.paths as string[]) await r.remove(x)
    })
  })

  ipcMain.handle(IPC.sftpEdit, (_e, p: unknown) => {
    if (!isObj(p) || !isRemotePath(p.path) || typeof p.id !== 'string')
      throw new Error('INVALID_ARGS')
    const remote = sftp.get(p.id).remote()
    return fsOp(() => sftp.edits.open(p.id as string, remote, p.path as string))
  })
  ipcMain.on(IPC.sftpEditForce, (_e, p: unknown) => {
    if (isObj(p) && typeof p.id === 'string') sftp.edits.force(p.id)
  })
  ipcMain.on(IPC.sftpEditStop, (_e, p: unknown) => {
    if (isObj(p) && typeof p.id === 'string') sftp.edits.stop(p.id)
  })
  ipcMain.handle(IPC.sftpEdits, () => sftp.edits.list())

  ipcMain.handle(IPC.localHome, () => os.homedir())
  ipcMain.handle(IPC.localList, (_e, p: unknown) => {
    if (!isObj(p) || !(p.path === DRIVES || isLocalPath(p.path))) throw new Error('INVALID_ARGS')
    return fsOp(() => listLocal(p.path as string))
  })
  ipcMain.handle(IPC.localMkdir, (_e, p: unknown) => {
    if (!isObj(p) || !isLocalPath(p.dir) || !isName(p.name)) throw new Error('INVALID_ARGS')
    return fsOp(() => fsp.mkdir(path.join(p.dir as string, p.name as string)))
  })
  ipcMain.handle(IPC.localRename, (_e, p: unknown) => {
    if (!isObj(p) || !isLocalPath(p.path) || !isName(p.name)) throw new Error('INVALID_ARGS')
    const from = p.path as string
    const to = path.join(path.dirname(from), p.name as string)
    return fsOp(async () => {
      // fs.rename silently replaces an existing file; refuse instead.
      if (await localFs.stat(to)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      await fsp.rename(from, to)
    })
  })
  ipcMain.handle(IPC.localTrash, (_e, p: unknown) => {
    if (!isObj(p) || !Array.isArray(p.paths) || p.paths.length > MAX_ITEMS) {
      throw new Error('INVALID_ARGS')
    }
    if (!p.paths.every(isLocalPath)) throw new Error('INVALID_ARGS')
    // Local deletes go to the Recycle Bin, so they can be undone.
    return fsOp(async () => {
      for (const x of p.paths as string[]) await shell.trashItem(x)
    })
  })

  ipcMain.handle(IPC.transferStart, (_e, p: unknown) => {
    if (
      !isObj(p) ||
      typeof p.owner !== 'string' ||
      p.owner.length === 0 ||
      p.owner.length > 64 ||
      !Array.isArray(p.sources) ||
      p.sources.length === 0 ||
      p.sources.length > MAX_ITEMS
    ) {
      throw new Error('INVALID_ARGS')
    }
    // Each side is this PC (null) or an open SFTP session, in any combination.
    const side = (
      id: unknown
    ): { id: string | null; fs: FileSystem; ok: (x: unknown) => boolean } => {
      if (id === null) return { id: null, fs: localFs, ok: isLocalPath }
      if (typeof id !== 'string') throw new Error('INVALID_ARGS')
      return { id, fs: sftp.get(id).remote(), ok: isRemotePath }
    }
    const from = side(p.from)
    const to = side(p.to)
    if (!p.sources.every(from.ok) || !to.ok(p.targetDir)) throw new Error('INVALID_ARGS')
    return (p.sources as string[]).map((src) =>
      sftp.transfers.add({
        owner: p.owner as string,
        from: from.id,
        to: to.id,
        src: from.fs,
        srcPath: src,
        dst: to.fs,
        dstDir: p.targetDir as string
      })
    )
  })
  ipcMain.on(IPC.transferCancel, (_e, p: unknown) => {
    if (isObj(p) && typeof p.id === 'string') sftp.transfers.cancel(p.id)
  })
  ipcMain.on(IPC.transferRetry, (_e, p: unknown) => {
    if (isObj(p) && typeof p.id === 'string') sftp.transfers.retry(p.id, p.overwrite === true)
  })
  ipcMain.on(IPC.transferClear, (_e, p: unknown) => {
    if (isObj(p) && typeof p.owner === 'string' && p.closed === true) sftp.paneClosed(p.owner)
    else sftp.transfers.clearFinished(isObj(p) && typeof p.owner === 'string' ? p.owner : undefined)
  })
  ipcMain.handle(IPC.transferList, () => sftp.transfers.list())
}
