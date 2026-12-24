import net from 'node:net'
import { StringDecoder } from 'node:string_decoder'
import type { Session } from './types'

const IAC = 255
const DONT = 254
const DO = 253
const WONT = 252
const WILL = 251
const SB = 250
const SE = 240
const ECHO = 1
const SGA = 3
const TTYPE = 24
const NAWS = 31
const TTYPE_SEND = 1
const TTYPE_IS = 0

/**
 * Telnet option handling (RFC 854/855): splits incoming bytes into data and
 * answers negotiations. Fuyplex agrees to the server echoing (ECHO), to
 * suppress-go-ahead, to send its terminal type and window size; every other
 * option is refused, so the session stays a plain character stream.
 */
export class TelnetParser {
  private state: 'data' | 'iac' | 'opt' | 'sb' | 'sbiac' = 'data'
  private verb = 0
  private sb: number[] = []
  private naws = false

  constructor(
    private readonly reply: (b: Buffer) => void,
    private size: { cols: number; rows: number }
  ) {}

  /** Data bytes of `chunk` (negotiations removed; replies sent). */
  feed(chunk: Buffer): Buffer {
    const out: number[] = []
    for (const b of chunk) {
      switch (this.state) {
        case 'data':
          if (b === IAC) this.state = 'iac'
          else out.push(b)
          break
        case 'iac':
          if (b === IAC) {
            out.push(IAC)
            this.state = 'data'
          } else if (b === DO || b === DONT || b === WILL || b === WONT) {
            this.verb = b
            this.state = 'opt'
          } else if (b === SB) {
            this.sb = []
            this.state = 'sb'
          } else this.state = 'data' // GA, NOP, …
          break
        case 'opt':
          this.negotiate(this.verb, b)
          this.state = 'data'
          break
        case 'sb':
          if (b === IAC) this.state = 'sbiac'
          else if (this.sb.length < 256) this.sb.push(b)
          break
        case 'sbiac':
          if (b === SE) {
            this.subnegotiation(this.sb)
            this.state = 'data'
          } else {
            if (b === IAC && this.sb.length < 256) this.sb.push(IAC)
            this.state = 'sb'
          }
          break
      }
    }
    return Buffer.from(out)
  }

  resize(cols: number, rows: number): void {
    this.size = { cols, rows }
    if (this.naws) this.sendSize()
  }

  private send(...bytes: number[]): void {
    this.reply(Buffer.from(bytes))
  }

  private sendSize(): void {
    const { cols, rows } = this.size
    const v = [cols >> 8, cols & 255, rows >> 8, rows & 255].flatMap((x) =>
      x === IAC ? [IAC, IAC] : [x]
    )
    this.send(IAC, SB, NAWS, ...v, IAC, SE)
  }

  private negotiate(verb: number, opt: number): void {
    if (verb === DO) {
      if (opt === TTYPE || opt === SGA) this.send(IAC, WILL, opt)
      else if (opt === NAWS) {
        this.send(IAC, WILL, NAWS)
        this.naws = true
        this.sendSize()
      } else this.send(IAC, WONT, opt)
    } else if (verb === WILL) {
      this.send(IAC, opt === ECHO || opt === SGA ? DO : DONT, opt)
    } else if (verb === DONT) {
      if (opt === NAWS) this.naws = false
      this.send(IAC, WONT, opt)
    }
    // WONT needs no answer.
  }

  private subnegotiation(sb: number[]): void {
    if (sb[0] === TTYPE && sb[1] === TTYPE_SEND) {
      this.send(IAC, SB, TTYPE, TTYPE_IS, ...Buffer.from('XTERM-256COLOR'), IAC, SE)
    }
  }
}

/** Bytes to send for typed text: IAC doubled, a bare CR sent as CR NUL (RFC 854). */
export function encodeInput(d: string): Buffer {
  const raw = Buffer.from(d, 'utf8')
  const out: number[] = []
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i]
    out.push(b)
    if (b === IAC) out.push(IAC)
    else if (b === 13 && raw[i + 1] !== 10) out.push(0)
  }
  return Buffer.from(out)
}

/** A telnet connection as a terminal session. Unencrypted: the editor warns about it. */
export function createTelnetSession(opts: {
  host: string
  port: number
  cols: number
  rows: number
}): Session {
  const dataCbs: Array<(d: string) => void> = []
  const exitCbs: Array<(code: number | null) => void> = []
  const emit = (d: string): void => {
    if (d) for (const cb of dataCbs) cb(d)
  }
  let ended = false
  const end = (code: number | null): void => {
    if (ended) return
    ended = true
    for (const cb of exitCbs) cb(code)
  }
  const sock = net.connect(opts.port, opts.host)
  const parser = new TelnetParser((b) => sock.write(b), { cols: opts.cols, rows: opts.rows })
  const text = new StringDecoder('utf8')
  setImmediate(() =>
    emit(
      `\x1b[2m[fuyplex] connecting to ${opts.host}:${opts.port} (telnet, unencrypted)…\x1b[0m\r\n`
    )
  )
  sock.setNoDelay(true)
  sock.on('data', (b: Buffer) => emit(text.write(parser.feed(b))))
  sock.on('error', (err: NodeJS.ErrnoException) => {
    const why =
      err.code === 'ECONNREFUSED'
        ? 'connection refused'
        : err.code === 'ENOTFOUND'
          ? 'host not found'
          : err.code === 'ETIMEDOUT'
            ? 'timed out'
            : err.message
    emit(`\r\n\x1b[31m[fuyplex] ${why}\x1b[0m\r\n`)
    end(null)
  })
  sock.on('close', () => end(0))
  return {
    write: (d) => {
      if (!ended) sock.write(encodeInput(d))
    },
    resize: (c, r) => parser.resize(c, r),
    pause: () => void sock.pause(),
    resume: () => void sock.resume(),
    close: () => {
      sock.destroy()
      end(null)
    },
    onData: (cb) => {
      dataCbs.push(cb)
    },
    onExit: (cb) => {
      exitCbs.push(cb)
    }
  }
}
