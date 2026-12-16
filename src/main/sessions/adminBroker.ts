import net from 'node:net'
import {
  BROKER_SWITCH,
  encode,
  isBrokerPipe,
  isBrokerToken,
  lineReader,
  type SpawnSpec,
  type ToBroker
} from './elevatedPty'

/** The part of node-pty the broker uses (a fake one in unit tests). */
export interface PtyLike {
  onData(cb: (d: string) => void): void
  onExit(cb: (e: { exitCode: number }) => void): void
  write(d: string): void
  resize(cols: number, rows: number): void
  kill(): void
}
export type SpawnPty = (spec: SpawnSpec) => PtyLike

/** Pipe and token after BROKER_SWITCH, or null when they are missing or malformed. */
export function brokerArgs(argv: string[]): { pipe: string; token: string } | null {
  const i = argv.indexOf(BROKER_SWITCH)
  if (i < 0) return null
  const pipe = argv[i + 1] ?? ''
  const token = argv[i + 2] ?? ''
  return isBrokerPipe(pipe) && isBrokerToken(token) ? { pipe, token } : null
}

const isDim = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 1000

export function isSpawnSpec(m: unknown): m is SpawnSpec {
  const o = m as Record<string, unknown>
  return (
    !!o &&
    typeof o.file === 'string' &&
    o.file !== '' &&
    Array.isArray(o.args) &&
    o.args.every((a) => typeof a === 'string') &&
    typeof o.cwd === 'string' &&
    !!o.env &&
    typeof o.env === 'object' &&
    Object.values(o.env).every((v) => typeof v === 'string') &&
    isDim(o.cols) &&
    isDim(o.rows)
  )
}

/**
 * The elevated side: connects to Fuyplex's pipe, proves the token, starts the one shell
 * it is sent and relays it. It ends with the shell or when Fuyplex goes away, and
 * resolves the exit code for the process.
 */
export function runAdminBroker(
  argv: string[],
  spawn: SpawnPty,
  timeoutMs = 15_000
): Promise<number> {
  const a = brokerArgs(argv)
  if (!a) return Promise.resolve(2)
  return new Promise((resolve) => {
    let pty: PtyLike | null = null
    let done = false
    const end = (code: number): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        pty?.kill()
      } catch {
        /* already exited */
      }
      sock.end()
      resolve(code)
    }
    // Fuyplex must send the shell soon after the connection; otherwise give up.
    const timer = setTimeout(() => end(3), timeoutMs)
    const sock = net.connect(a.pipe, () => {
      sock.write(encode({ t: 'hello', token: a.token }))
    })
    const read = lineReader(
      (raw) => {
        const m = raw as ToBroker
        if (!pty) {
          if (m?.t !== 'spawn' || !isSpawnSpec(m)) return end(4)
          clearTimeout(timer)
          const { file, args, cwd, env, cols, rows } = m
          try {
            pty = spawn({ file, args, cwd, env, cols, rows })
          } catch (err) {
            sock.write(encode({ t: 'error', message: `could not start ${m.file}: ${String(err)}` }))
            return end(5)
          }
          pty.onData((d) => {
            if (!sock.destroyed) sock.write(encode({ t: 'data', d }))
          })
          pty.onExit((e) => {
            if (!sock.destroyed) sock.write(encode({ t: 'exit', code: e.exitCode }))
            pty = null
            end(0)
          })
          return
        }
        try {
          if (m?.t === 'input' && typeof m.d === 'string') pty.write(m.d)
          else if (m?.t === 'resize' && isDim(m.cols) && isDim(m.rows)) pty.resize(m.cols, m.rows)
          else if (m?.t === 'kill') end(0)
        } catch {
          /* the shell is exiting */
        }
      },
      () => end(4)
    )
    sock.on('data', read)
    sock.on('error', () => end(1))
    sock.on('close', () => end(0))
  })
}
