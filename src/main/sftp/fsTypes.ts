import type { Readable, Writable } from 'node:stream'
import type { EntryKind, FileEntry } from '../../shared/sftp'

/** What the transfer queue needs from either side; local and remote implement it. */
export interface FileSystem {
  /** posix for SFTP, win32 for Windows paths. */
  readonly sep: '/' | '\\'
  join(dir: string, name: string): string
  basename(p: string): string
  list(dir: string): Promise<FileEntry[]>
  /** null when the path does not exist; links are followed. */
  /** `perm` is the Unix permission bits (remote only). */
  stat(p: string): Promise<{ kind: EntryKind; size: number; mtime?: number; perm?: number } | null>
  /** Bytes of a plain file; null when it is missing, a link or anything else. */
  regularSize(p: string): Promise<number | null>
  mkdir(p: string): Promise<void>
  /** `start` skips that many bytes. */
  readStream(p: string, opts?: { start?: number }): Readable
  /**
   * `exclusive` fails when the file already exists instead of truncating it.
   * `mode` is the Unix permission for a new remote file (default 0644).
   * `start` writes into the existing file from that offset and keeps what is before it.
   */
  writeStream(p: string, opts?: { exclusive?: boolean; mode?: number; start?: number }): Writable
  /** Removes one file (used for partial files after a failed copy). */
  removeFile(p: string): Promise<void>
  /** Moves a file; the target must not exist. */
  rename(from: string, to: string): Promise<void>
  /**
   * Moves `from` over an existing `to`. When it fails, `to` is still the old file
   * (never neither of the two).
   */
  replace(from: string, to: string): Promise<void>
}
