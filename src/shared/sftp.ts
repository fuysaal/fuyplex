/** Types shared by the SFTP backend, the IPC layer and the two-panel browser. */

export type EntryKind = 'file' | 'dir' | 'link'

export interface FileEntry {
  name: string
  kind: EntryKind
  /** Bytes; 0 for directories. */
  size: number
  /** Last modified, ms since epoch (0 when unknown). */
  mtime: number
  /** A symlink or junction; `kind` is what it points to. Folder copies skip links. */
  link?: boolean
}

/** Local panel root that lists the drives ("This PC"). */
export const DRIVES = ''

export type Side = 'local' | 'remote'
/** upload: this PC → server, download: server → this PC, copy: server → server (or PC → PC). */
export type TransferDirection = 'upload' | 'download' | 'copy'
export type TransferStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface TransferInfo {
  id: string
  /** File browser pane that started it (its list shows only its own transfers). */
  owner: string
  /** SFTP session read from; null for this PC. */
  from: string | null
  /** SFTP session written to; null for this PC. */
  to: string | null
  direction: TransferDirection
  /** File or folder name being copied. */
  name: string
  source: string
  /** Full destination path. */
  target: string
  isDir: boolean
  bytes: number
  /** Total bytes; null while a folder is still being measured. */
  total: number | null
  status: TransferStatus
  /** Bytes per second over the last few seconds (0 when idle). */
  speed: number
  /** Seconds left at the current speed, or null when unknown. */
  eta: number | null
  /** Short user-facing reason when failed. */
  error: string | null
  /** EXISTS when the target is already there (retry with overwrite), else null. */
  errorCode: 'EXISTS' | null
  /** Failed or cancelled, but a retry continues with what is already copied. */
  resumable: boolean
}

export type SftpState = 'connecting' | 'ready' | 'closed'

export interface SftpStatus {
  id: string
  state: SftpState
  /** Connection or protocol error to show, when closed because of one. */
  error: string | null
  /** Progress text while connecting. */
  info: string | null
}

/** A remote file open in a local editor (see RemoteEdits). */
export interface EditStatus {
  id: string
  sessionId: string
  path: string
  /** open: waiting for saves; conflict: changed on the server, not uploaded. */
  state: 'open' | 'uploading' | 'saved' | 'conflict' | 'error' | 'closed'
  at: number
  error: string | null
}
