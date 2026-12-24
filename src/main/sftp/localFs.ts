import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { FileEntry } from '../../shared/sftp'
import type { FileSystem } from './fsTypes'

/** Folder entries; unreadable entries (locked system files) are skipped, not fatal. */
async function listDir(dir: string): Promise<FileEntry[]> {
  const dirents = await fsp.readdir(dir, { withFileTypes: true })
  const out = await Promise.all(
    dirents.map(async (d): Promise<FileEntry | null> => {
      const full = path.join(dir, d.name)
      try {
        const st = await fsp.stat(full)
        const kind = st.isDirectory() ? 'dir' : 'file'
        const entry: FileEntry = {
          name: d.name,
          kind,
          size: st.isDirectory() ? 0 : st.size,
          mtime: st.mtimeMs
        }
        // Junctions report as symbolic links too.
        if (d.isSymbolicLink()) entry.link = true
        return entry
      } catch {
        return null
      }
    })
  )
  return out.filter((e): e is FileEntry => e !== null)
}

export const localFs: FileSystem = {
  sep: path.sep as '/' | '\\',
  join: (dir, name) => path.join(dir, name),
  basename: (p) => path.basename(p),
  list: listDir,
  stat: async (p) => {
    try {
      const st = await fsp.stat(p)
      return {
        kind: st.isDirectory() ? 'dir' : 'file',
        size: st.isDirectory() ? 0 : st.size,
        mtime: st.mtimeMs
      }
    } catch {
      return null
    }
  },
  regularSize: async (p) => {
    try {
      const st = await fsp.lstat(p)
      return st.isFile() ? st.size : null
    } catch {
      return null
    }
  },
  mkdir: async (p) => {
    await fsp.mkdir(p)
  },
  readStream: (p, opts) => fs.createReadStream(p, { start: opts?.start ?? 0 }),
  writeStream: (p, opts) =>
    opts?.start !== undefined
      ? fs.createWriteStream(p, { flags: 'r+', start: opts.start })
      : fs.createWriteStream(p, { flags: opts?.exclusive ? 'wx' : 'w' }),
  removeFile: (p) => fsp.rm(p, { force: true }),
  rename: (from, to) => fsp.rename(from, to),
  // fs.rename replaces the target in one step on Windows (MoveFileEx REPLACE_EXISTING).
  replace: (from, to) => fsp.rename(from, to)
}

/** Existing drive roots such as "C:\\" (Windows only). */
export function listDrives(exists: (p: string) => boolean = fs.existsSync): string[] {
  const out: string[] = []
  for (let c = 65; c <= 90; c++) {
    const root = `${String.fromCharCode(c)}:\\`
    if (exists(root)) out.push(root)
  }
  return out
}
