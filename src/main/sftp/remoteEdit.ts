import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import type { RemoteFs } from './remoteFs'
import type { EditStatus } from '../../shared/sftp'

/** Largest file opened for editing. */
export const MAX_EDIT = 50 * 1024 * 1024
/** Saves are uploaded this long after the last write (editors write in bursts). */
const SETTLE_MS = 600
/**
 * The local copy is also checked this often. Folder watchers can miss a save
 * (macOS FSEvents starts late and may drop events); this catches it.
 */
const POLL_MS = 1000

/**
 * Types Windows would run (or that run code) when "opened". A remote file of one
 * of these is never handed to the default program: it opens as text in Notepad.
 */
const RUNNABLE = new Set(
  (
    'exe com bat cmd ps1 psm1 psd1 vbs vbe js jse wsf wsh msi msp scr lnk hta cpl jar reg pif url ' +
    'application appref-ms msc gadget inf scf chm hlp mht mhtml library-ms settingcontent-ms ' +
    'website appx appxbundle msix msixbundle diagcab xll xbap py pyw rb pl ' +
    // Mounted images, installers, search and script components, Office with macros or DDE.
    'iso img vhd vhdx appinstaller search-ms searchconnector-ms wsc sct ps1xml iqy slk docm xlsm pptm xlam ' +
    // Linux and macOS: scripts, launchers, packages and app bundles.
    'sh bash zsh fish csh ksh run bin desktop appimage deb rpm snap flatpakref command tool app dmg pkg workflow scpt'
  ).split(' ')
)
export const isRunnable = (name: string): boolean =>
  RUNNABLE.has(path.extname(name).slice(1).toLowerCase())

/** A remote name made safe as a Windows file name (it is chosen by the server). */
export function localName(remote: string): string {
  let n = remote
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '')
    .slice(0, 120)
  if (n === '' || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = '_' + n
  return n
}

/** Folder of the local copies; emptied when Fuyplex starts and quits. */
export const editRoot = (): string => path.join(os.tmpdir(), 'fuyplex-edit')

interface Edit {
  info: EditStatus
  fsys: RemoteFs
  local: string
  /** Remote modification time when downloaded or last uploaded. */
  known: { mtime: number | undefined; size: number }
  watcher: fs.FSWatcher | null
  poll: ReturnType<typeof setInterval> | undefined
  /** Local size and mtime last seen by the poll, so each change triggers once. */
  seen: { size: number; mtime: number }
  timer: ReturnType<typeof setTimeout> | undefined
  busy: boolean
  again: boolean
  /** Local content uploaded last, so a touch without changes is not re-sent. */
  lastSize: number
  lastMtime: number
}

/**
 * Remote files opened in a local editor. The local copy is watched; each save is
 * uploaded (through a part file, so the old file stays until the new one is in
 * place) unless the file changed on the server meanwhile: then it waits for
 * "Upload anyway".
 */
export class RemoteEdits {
  private edits = new Map<string, Edit>()

  constructor(
    private readonly emit: (s: EditStatus) => void,
    private readonly openFile: (file: string) => Promise<void>
  ) {}

  list(): EditStatus[] {
    return [...this.edits.values()].map((e) => ({ ...e.info }))
  }

  async open(sessionId: string, fsys: RemoteFs, remote: string): Promise<EditStatus> {
    const st = await fsys.stat(remote)
    if (!st || st.kind !== 'file') throw new Error('FS_NOT_FOUND')
    if (st.size > MAX_EDIT) throw new Error('TOO_LARGE')
    const id = randomUUID()
    const dir = path.join(editRoot(), id)
    fs.mkdirSync(dir, { recursive: true })
    const local = path.join(dir, localName(path.posix.basename(remote)))
    await pipeline(fsys.readStream(remote), fs.createWriteStream(local, { flags: 'wx' }))
    const ls = fs.statSync(local)
    const e: Edit = {
      info: { id, sessionId, path: remote, state: 'open', at: Date.now(), error: null },
      fsys,
      local,
      known: { mtime: st.mtime, size: st.size },
      watcher: null,
      poll: undefined,
      seen: { size: ls.size, mtime: ls.mtimeMs },
      timer: undefined,
      busy: false,
      again: false,
      lastSize: ls.size,
      lastMtime: ls.mtimeMs
    }
    this.edits.set(id, e)
    // Editors save by replacing the file, so the folder is watched, not the file.
    const changed = (): void => {
      clearTimeout(e.timer)
      e.timer = setTimeout(() => void this.upload(e, false), SETTLE_MS)
    }
    e.watcher = fs.watch(dir, changed)
    e.poll = setInterval(() => {
      let st: fs.Stats
      try {
        st = fs.statSync(local)
      } catch {
        return // being replaced by the editor
      }
      if (st.size === e.seen.size && st.mtimeMs === e.seen.mtime) return
      e.seen = { size: st.size, mtime: st.mtimeMs }
      changed()
    }, POLL_MS)
    e.poll.unref?.()
    this.send(e)
    await this.openFile(local)
    return { ...e.info }
  }

  /** Uploads despite a change on the server. */
  force(id: string): void {
    const e = this.edits.get(id)
    if (e) void this.upload(e, true)
  }

  stop(id: string): void {
    const e = this.edits.get(id)
    if (!e) return
    clearTimeout(e.timer)
    clearInterval(e.poll)
    e.watcher?.close()
    this.edits.delete(id)
    e.info = { ...e.info, state: 'closed' }
    this.send(e)
    fs.rmSync(path.dirname(e.local), { recursive: true, force: true })
  }

  /** The SFTP session ended: its edits stop (unsaved uploads cannot happen). */
  endSession(sessionId: string): void {
    for (const e of [...this.edits.values()])
      if (e.info.sessionId === sessionId) this.stop(e.info.id)
  }

  stopAll(): void {
    for (const id of [...this.edits.keys()]) this.stop(id)
  }

  private send(e: Edit): void {
    this.emit({ ...e.info })
  }

  private async upload(e: Edit, force: boolean): Promise<void> {
    if (!this.edits.has(e.info.id)) return
    if (e.busy) {
      e.again = true
      return
    }
    let ls: fs.Stats
    try {
      ls = fs.statSync(e.local)
    } catch {
      return // being replaced by the editor; the next event uploads it
    }
    if (!force && ls.size === e.lastSize && ls.mtimeMs === e.lastMtime) return
    e.busy = true
    try {
      const now = await e.fsys.stat(e.info.path)
      const changed =
        now !== null &&
        (now.size !== e.known.size || (now.mtime !== undefined && now.mtime !== e.known.mtime))
      if (changed && !force) {
        e.info = { ...e.info, state: 'conflict', at: Date.now(), error: null }
        this.send(e)
        return
      }
      e.info = { ...e.info, state: 'uploading', at: Date.now(), error: null }
      this.send(e)
      const part = e.info.path + '.fuyplex-part'
      await e.fsys.removeFile(part).catch(() => {})
      await pipeline(
        fs.createReadStream(e.local),
        e.fsys.writeStream(part, { exclusive: true, mode: now?.perm })
      )
      if (now) await e.fsys.replace(part, e.info.path)
      else await e.fsys.rename(part, e.info.path)
      const after = await e.fsys.stat(e.info.path)
      e.known = { mtime: after?.mtime, size: after?.size ?? ls.size }
      e.lastSize = ls.size
      e.lastMtime = ls.mtimeMs
      e.info = { ...e.info, state: 'saved', at: Date.now(), error: null }
    } catch (err) {
      e.info = {
        ...e.info,
        state: 'error',
        at: Date.now(),
        error:
          err instanceof Error && err.message === 'NOT_READY' ? 'Not connected' : 'Upload failed'
      }
    } finally {
      e.busy = false
    }
    this.send(e)
    if (e.again) {
      e.again = false
      void this.upload(e, false)
    }
  }
}
