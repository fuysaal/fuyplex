export interface Session {
  write(d: string): void
  resize(cols: number, rows: number): void
  close(): void
  onData(cb: (d: string) => void): void
  /** Output that is not shown, only recorded (see cleanStart.ts). */
  onHidden?(cb: (d: string) => void): void
  /** Stops reading output (the other side then waits) until `resume`. */
  pause?(): void
  resume?(): void
  onExit(cb: (code: number | null) => void): void
  /** Current folder of the shell when the session can find it out, else null. */
  cwd?(): Promise<string | null>
  /** The file a printed path means on this computer (local shells only), null if none. */
  fileOf?(path: string, cwd: string | null): Promise<string | null>
  /** SFTP on this session's own connection (SSH only): no second login. */
  openSftp?(): Promise<import('ssh2').SFTPWrapper>
  /** Round trip to the server in ms (SSH only); null when it cannot be measured. */
  latency?(): Promise<number | null>
  /**
   * Another terminal on this session's connection (SSH only), as the shell is now: same
   * folder, root when the user became root. null when there is nothing to share yet.
   */
  split?(size: { cols: number; rows: number }, startIn?: string): Session | null
}
