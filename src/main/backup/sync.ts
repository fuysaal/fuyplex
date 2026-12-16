import fs from 'node:fs'
import path from 'node:path'
import { SYNC_FILE, type SyncInfo } from '../../shared/backup'
import { readJsonSafe, writeJsonAtomic } from '../store/jsonFile'

/**
 * Sync folder: a folder the user already syncs (OneDrive, Dropbox, Syncthing, a network
 * share, a USB stick). Fuyplex writes and reads one backup file there; no server of ours.
 */
interface SyncState {
  folder: string | null
  lastSync: string | null
}

const STATE_FILE = 'sync.json'
/** File systems keep times with a few seconds' slack (FAT: 2 s); a sync tool may touch them. */
const SLACK_MS = 3000

export function loadSync(userData: string): SyncState {
  const r = readJsonSafe<unknown>(path.join(userData, STATE_FILE), {})
  const o = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>
  return {
    folder: typeof o.folder === 'string' && path.isAbsolute(o.folder) ? o.folder : null,
    lastSync: typeof o.lastSync === 'string' ? o.lastSync : null
  }
}

export function saveSync(userData: string, s: SyncState): void {
  writeJsonAtomic(path.join(userData, STATE_FILE), s)
}

export const syncFile = (folder: string): string => path.join(folder, SYNC_FILE)

export function syncInfo(s: SyncState): SyncInfo {
  if (!s.folder)
    return { folder: null, modified: null, lastSync: s.lastSync, newerElsewhere: false }
  let modified: Date | null
  try {
    modified = fs.statSync(syncFile(s.folder)).mtime
  } catch {
    modified = null
  }
  const last = s.lastSync ? Date.parse(s.lastSync) : NaN
  return {
    folder: s.folder,
    modified: modified ? modified.toISOString() : null,
    lastSync: s.lastSync,
    newerElsewhere:
      modified !== null && (Number.isNaN(last) || modified.getTime() > last + SLACK_MS)
  }
}

/** Marks the file as written or loaded by this PC now. */
export function touchSync(userData: string, s: SyncState, now: Date): SyncState {
  const next = { ...s, lastSync: now.toISOString() }
  saveSync(userData, next)
  return next
}
