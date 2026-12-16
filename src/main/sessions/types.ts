export interface Session {
  write(d: string): void
  resize(cols: number, rows: number): void
  close(): void
  onData(cb: (d: string) => void): void
  onExit(cb: (code: number | null) => void): void
  /** Current folder of the shell when the session can find it out, else null. */
  cwd?(): Promise<string | null>
  /** SFTP on this session's own connection (SSH only): no second login. */
  openSftp?(): Promise<import('ssh2').SFTPWrapper>
  /** Round trip to the server in ms (SSH only); null when it cannot be measured. */
  latency?(): Promise<number | null>
}
