/** Session logs shown in the Logs tab and how long they are kept. */

export type LogRetention = 'none' | 'day' | 'week' | 'month' | 'never' | 'custom'
export const LOG_RETENTIONS: readonly LogRetention[] = [
  'never',
  'day',
  'week',
  'month',
  'custom',
  'none'
]
export const RETENTION_LABELS: Record<LogRetention, string> = {
  none: "Don't keep logs (record nothing, delete existing)",
  day: '1 day',
  week: '1 week',
  month: '1 month (30 days)',
  never: 'Forever (never delete)',
  custom: 'Custom…'
}
export const MIN_RETENTION_DAYS = 1
export const MAX_RETENTION_DAYS = 3650

export const isRetentionDays = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= MIN_RETENTION_DAYS && v <= MAX_RETENTION_DAYS

export interface LogEntry {
  /** File name in the log folder. */
  name: string
  /** Session label (user@host:port or the shell). */
  label: string
  /** Start time from the file name, ms since epoch. */
  started: number
  /** Last write, ms since epoch. */
  modified: number
  size: number
  /** A .sha256 was written when the log closed. */
  checksum: boolean
  /** An asciinema .cast recording exists. */
  cast: boolean
  /** Its session is still running. */
  open: boolean
}

/** Result of checking a log against its .sha256. */
export type LogVerdict = 'ok' | 'modified' | 'missing'
