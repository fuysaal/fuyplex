import type { FileEntry, Side } from '../../../../shared/sftp'
import { isWindowsUi } from '../../platform'

/** Local paths are Windows paths ('' is the drive list) only on Windows; elsewhere posix like remote. */
const posix = (side: Side): boolean => side === 'remote' || !isWindowsUi()

/** Remote paths are posix; local paths are Windows paths and '' is the drive list. */
export function joinPath(side: Side, dir: string, name: string): string {
  if (posix(side)) return dir.endsWith('/') ? dir + name : `${dir}/${name}`
  if (dir === '') return name
  return dir.endsWith('\\') ? dir + name : `${dir}\\${name}`
}

/** Folder above `p`, or null at the top (remote "/", local drive list). */
export function parentPath(side: Side, p: string): string | null {
  if (posix(side)) {
    if (p === '/' || p === '') return null
    const i = p.replace(/\/+$/, '').lastIndexOf('/')
    return i <= 0 ? '/' : p.slice(0, i)
  }
  if (p === '') return null
  if (/^[A-Za-z]:\\?$/.test(p)) return ''
  const trimmed = p.replace(/\\+$/, '')
  const i = trimmed.lastIndexOf('\\')
  if (i < 0) return ''
  const parent = trimmed.slice(0, i)
  return /^[A-Za-z]:$/.test(parent) ? parent + '\\' : parent
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

export function sortEntries(list: FileEntry[]): FileEntry[] {
  return [...list].sort((a, b) => {
    const da = a.kind === 'dir' ? 0 : 1
    const db = b.kind === 'dir' ? 0 : 1
    return da - db || collator.compare(a.name, b.name)
  })
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

export function formatBytes(n: number): string {
  let v = n
  let u = 0
  while (v >= 1024 && u < UNITS.length - 1) {
    v /= 1024
    u++
  }
  return u === 0 ? `${v} B` : `${v.toFixed(1)} ${UNITS[u]}`
}

export function formatEta(sec: number | null): string {
  if (sec === null) return ''
  if (sec < 60) return `${sec} s`
  if (sec < 3600) return `${Math.floor(sec / 60)} min ${sec % 60} s`
  return `${Math.floor(sec / 3600)} h ${Math.floor((sec % 3600) / 60)} min`
}

export function formatDate(ms: number): string {
  if (!ms) return ''
  return new Date(ms).toLocaleString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}
