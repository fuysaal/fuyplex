/**
 * File transfer inside an SSH terminal: ZMODEM (`rz` / `sz`, lrzsz) and trzsz (`trz` /
 * `tsz`). It sits between the SSH channel and the terminal, on raw bytes: everything
 * that is not a transfer goes on to the terminal unchanged. Typing `rz` or `trz` asks
 * which files to send; `sz file` or `tsz file` asks where to save.
 */
import fs from 'node:fs'
import path from 'node:path'
import { TrzszFilter } from 'trzsz'
// zmodem.js has no types: the parts used here.
import ZmodemLib from 'zmodem.js/src/zmodem'

interface ZDetails {
  name: string
  size?: number
}
interface ZOffer {
  get_details(): ZDetails
  accept(o: { on_input: (p: number[] | Uint8Array) => void }): Promise<unknown>
  skip(): void
}
interface ZXfer {
  send(b: Uint8Array): void
  end(b?: Uint8Array): Promise<unknown>
}
interface ZSession {
  type: 'send' | 'receive'
  on(e: 'offer', f: (x: ZOffer) => void): void
  on(e: 'session_end', f: () => void): void
  start(): void
  abort(): void
  has_ended(): boolean
  close(): Promise<unknown>
  send_offer(p: {
    name: string
    size: number
    mtime: Date
    files_remaining: number
    bytes_remaining: number
  }): Promise<ZXfer | undefined>
}
interface ZDetection {
  confirm(): ZSession
  deny(): void
  get_session_role(): 'send' | 'receive'
}
interface ZSentry {
  consume(b: Uint8Array | number[]): void
}
const Zmodem = ZmodemLib as unknown as {
  Sentry: new (o: {
    to_terminal(b: number[] | Uint8Array): void
    sender(b: number[] | Uint8Array): void
    on_detect(d: ZDetection): void
    on_retract(): void
  }) => ZSentry
}

/** What the transfer needs from the app: file pickers (null = cancelled). */
export interface TransferUi {
  chooseFiles(directories: boolean): Promise<string[] | null>
  chooseFolder(): Promise<string | null>
}

export interface TransferDeps {
  /** Bytes for the terminal (not part of a transfer). */
  toTerminal(b: Buffer): void
  /** Bytes for the server. */
  toServer(b: Buffer | string): void
  ui: TransferUi
  columns: number
}

const CHUNK = 256 * 1024
const MAX_NAME = 255

/** A received file's name as a plain file in the chosen folder: no folders, no tricks. */
export function safeFileName(name: string): string | null {
  const base = name.split(/[\\/]/).pop() ?? ''
  const clean = [...base]
    .filter((c) => c.charCodeAt(0) >= 0x20 && !'<>:"|?*'.includes(c))
    .join('')
    .replace(/[. ]+$/, '')
  if (clean === '' || clean === '.' || clean === '..' || clean.length > MAX_NAME) return null
  // Windows device names cannot be files.
  if (/^(con|prn|aux|nul|com\d|lpt\d)\s*(\..*)?$/i.test(clean)) return `_${clean}`
  return clean
}

/** "report.pdf" → "report (2).pdf" until the name is free. */
export function freeName(
  dir: string,
  name: string,
  exists: (p: string) => boolean = fs.existsSync
): string {
  let p = path.join(dir, name)
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let i = 2; exists(p); i++) p = path.join(dir, `${stem} (${i})${ext}`)
  return p
}

const size = (n: number): string =>
  n < 1024
    ? `${n} B`
    : n < 1024 ** 2
      ? `${(n / 1024).toFixed(1)} KB`
      : n < 1024 ** 3
        ? `${(n / 1024 ** 2).toFixed(1)} MB`
        : `${(n / 1024 ** 3).toFixed(2)} GB`

/**
 * The transfer tool a shell just said it does not have ("rz: command not found", Ubuntu's
 * "Command 'rz' not found", zsh's "command not found: rz"); null otherwise.
 */
export function missingTool(out: string): 'lrzsz' | 'trzsz' | null {
  // A whole line in a shell's own wording, so a log or a manual that mentions it is not one.
  const m =
    /^(?:-?[\w./]+: )?(?:(?:line )?\d+: )?(t?[rs]z): (?:command )?not found\r?$/m.exec(out) ??
    /^Command '(t?[rs]z)' not found/m.exec(out) ??
    /^(?:-?[\w./]+: )?command not found: (t?[rs]z)\r?$/m.exec(out)
  return m ? (m[1].startsWith('t') ? 'trzsz' : 'lrzsz') : null
}

const INSTALL: Record<'lrzsz' | 'trzsz', string> = {
  lrzsz: 'sudo apt install lrzsz (Debian, Ubuntu) or sudo dnf install lrzsz (Fedora, RHEL)',
  trzsz: 'pip install trzsz-svr'
}

export class TerminalTransfer {
  private trzsz: TrzszFilter
  private sentry: ZSentry
  private zsession: ZSession | null = null
  /** A ZMODEM start was seen and the file picker is open: the server's retries wait. */
  private choosing = false
  /** The "not installed" hint is given once per connection. */
  private hinted = false

  constructor(private d: TransferDeps) {
    this.sentry = this.newSentry()
    this.trzsz = new TrzszFilter({
      // Not a trzsz transfer: on to the ZMODEM check, then the terminal.
      writeToTerminal: (out) => this.toSentry(out),
      sendToServer: (input) => d.toServer(typeof input === 'string' ? input : Buffer.from(input)),
      chooseSendFiles: async (dirs) => (await d.ui.chooseFiles(dirs === true)) ?? undefined,
      chooseSaveDirectory: async () => (await d.ui.chooseFolder()) ?? undefined,
      terminalColumns: d.columns
    })
  }

  private newSentry(): ZSentry {
    return new Zmodem.Sentry({
      to_terminal: (b) => this.d.toTerminal(Buffer.from(b)),
      sender: (b) => this.d.toServer(Buffer.from(b)),
      on_detect: (det) => void this.onZmodem(det),
      on_retract: () => {}
    })
  }

  /**
   * Feeds the ZMODEM detector. zmodem.js throws on a session end it does not expect
   * (lrzsz may skip its final "OO") and then keeps that session: start afresh, and the
   * bytes are shell output again.
   */
  private consume(b: Uint8Array): void {
    try {
      this.sentry.consume(b)
    } catch (e) {
      const done = this.zsession?.has_ended() === true || /after ZFIN/.test(String(e))
      this.zsession = null
      this.sentry = this.newSentry()
      if (!done) this.note(`ZMODEM stopped: ${e instanceof Error ? e.message : String(e)}`, false)
      this.d.toTerminal(Buffer.from(b))
    }
  }

  private toSentry(out: string | ArrayBuffer | Uint8Array | Blob): void {
    if (typeof out === 'string') {
      this.d.toTerminal(Buffer.from(out, 'utf8'))
      return
    }
    if (out instanceof Uint8Array || out instanceof ArrayBuffer) {
      this.consume(new Uint8Array(out as ArrayBuffer))
      return
    }
    // A Blob only comes from browsers; read it to be safe.
    void (out as Blob).arrayBuffer().then((a) => this.consume(new Uint8Array(a)))
  }

  /** Raw output of the SSH channel. */
  fromServer(b: Buffer): void {
    if (this.choosing) return
    if (this.zActive()) {
      this.consume(b)
      return
    }
    this.trzsz.processServerOutput(new Uint8Array(b.buffer, b.byteOffset, b.byteLength))
    if (this.hinted || this.busy()) return
    const missing = missingTool(b.toString('latin1'))
    if (!missing) return
    this.hinted = true
    this.note(
      `${missing} is not installed on this server. Install it there: ${INSTALL[missing]}. ` +
        'Or move files without it: right-click the host > Open SFTP.',
      false
    )
  }

  /** What the user types. During a ZMODEM transfer only Ctrl+C counts: it stops it. */
  fromUser(data: string): void {
    if (this.choosing) return
    if (this.zActive()) {
      if (data.includes('\x03')) this.abortZmodem('cancelled')
      return
    }
    this.trzsz.processTerminalInput(data)
  }

  setColumns(cols: number): void {
    this.trzsz.setTerminalColumns(cols)
  }

  busy(): boolean {
    return this.choosing || this.zActive() || this.trzsz.isTransferringFiles()
  }

  /** A confirmed ZMODEM session that has not ended (the library knows best). */
  private zActive(): boolean {
    const s = this.zsession
    if (s && s.has_ended()) this.zsession = null
    return this.zsession !== null
  }

  private note(text: string, ok = true): void {
    this.d.toTerminal(Buffer.from(`\r\n\x1b[${ok ? '2' : '33'}m[fuyplex] ${text}\x1b[0m\r\n`))
  }

  private abortZmodem(why: string): void {
    const s = this.zsession
    this.zsession = null
    // A receive waiting for the session's end would otherwise wait forever.
    this.receiveDone?.()
    this.receiveDone = null
    try {
      s?.abort()
    } catch {
      /* already over */
    }
    this.note(`ZMODEM ${why}`, false)
  }

  private async onZmodem(det: ZDetection): Promise<void> {
    if (this.choosing || this.zActive()) return det.deny()
    // The server wants to send (sz): where to?  It wants to receive (rz): what?
    const role = det.get_session_role()
    let folder: string | null = null
    let files: string[] | null = null
    this.choosing = true
    try {
      if (role === 'receive') folder = await this.d.ui.chooseFolder()
      else files = await this.d.ui.chooseFiles(false)
    } finally {
      this.choosing = false
    }
    // The start header was printed on the current line ("**B01…"): clear it.
    this.d.toTerminal(Buffer.from('\r\x1b[2K'))
    if ((role === 'receive' && !folder) || (role === 'send' && !files?.length)) {
      det.deny()
      this.d.toServer(Buffer.from('\x18'.repeat(8) + '\b'.repeat(8)))
      this.note('ZMODEM transfer cancelled', false)
      return
    }
    const s = det.confirm()
    this.zsession = s
    try {
      if (s.type === 'receive') await this.receive(s, folder!)
      else await this.send(s, files!)
    } catch (e) {
      this.abortZmodem(`failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  private receiveDone: (() => void) | null = null

  private receive(s: ZSession, folder: string): Promise<void> {
    return new Promise((resolve) => {
      this.receiveDone = resolve
      s.on('offer', (xfer) => {
        const det = xfer.get_details()
        const name = safeFileName(det.name)
        if (!name) {
          this.note(`skipped a file with an unusable name: ${JSON.stringify(det.name)}`, false)
          return xfer.skip()
        }
        // A folder that is gone or read-only skips the file; the transfer goes on.
        let target: string
        let fd: number
        try {
          target = freeName(folder, name)
          fd = fs.openSync(target, 'wx')
        } catch (e) {
          this.note(`skipped ${name}: ${e instanceof Error ? e.message : String(e)}`, false)
          return xfer.skip()
        }
        let got = 0
        let writeError: string | null = null
        const fail = (why: string): void => {
          fs.closeSync(fd)
          fs.rmSync(target, { force: true })
          this.note(`${path.basename(target)} was not received (${why})`, false)
        }
        xfer
          .accept({
            on_input: (p) => {
              if (writeError) return
              try {
                const b = Buffer.from(p)
                fs.writeSync(fd, b)
                got += b.length
              } catch (e) {
                // e.g. the disk is full: the rest is read and dropped, the partial file removed.
                writeError = e instanceof Error ? e.message : String(e)
              }
            }
          })
          .then(
            () => {
              if (writeError) return fail(writeError)
              fs.closeSync(fd)
              this.note(`received ${path.basename(target)} (${size(got)}) in ${folder}`)
            },
            () => fail('incomplete')
          )
      })
      s.on('session_end', () => resolve())
      s.start()
    })
  }

  private async send(s: ZSession, files: string[]): Promise<void> {
    const list = files.map((f) => ({ f, st: fs.statSync(f) })).filter((x) => x.st.isFile())
    let remaining = list.reduce((n, x) => n + x.st.size, 0)
    for (let i = 0; i < list.length; i++) {
      const { f, st } = list[i]
      const xfer = await s.send_offer({
        name: path.basename(f),
        size: st.size,
        mtime: st.mtime,
        files_remaining: list.length - i,
        bytes_remaining: remaining
      })
      remaining -= st.size
      if (!xfer) {
        this.note(`the server skipped ${path.basename(f)}`, false)
        continue
      }
      const fh = await fs.promises.open(f, 'r')
      try {
        const buf = Buffer.alloc(CHUNK)
        for (;;) {
          const { bytesRead } = await fh.read(buf, 0, CHUNK, null)
          if (bytesRead === 0) break
          xfer.send(new Uint8Array(buf.subarray(0, bytesRead)))
          // Let the channel drain between pieces.
          await new Promise((r) => setImmediate(r))
        }
      } finally {
        await fh.close()
      }
      await xfer.end()
      this.note(`sent ${path.basename(f)} (${size(st.size)})`)
    }
    await s.close()
  }
}
