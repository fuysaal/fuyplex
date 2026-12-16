import { randomBytes, timingSafeEqual } from 'node:crypto'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { ELEVATE_CANCELLED_EXIT, elevateScript, runPowerShell, type RunPs } from './elevated'
import type { Session } from './types'
import { ADMIN_DECLINED_EXIT } from '../../shared/shells'

/**
 * Administrator terminal inside a Fuyplex tab.
 *
 * Windows keeps a normal program away from an elevated one, so Fuyplex starts a copy of
 * itself through UAC as a hidden helper (the "admin broker"). The helper starts the shell
 * on its own pseudo console and relays it over a named pipe that only this Fuyplex
 * created, under a random name, and that it closes to new clients once the helper has
 * proved it holds the one-time token. Like Windows' own `sudo` in inline mode, a
 * program already running as this user could watch or type into that pipe; the
 * setting text says so.
 */

/** Command-line switch that makes Fuyplex.exe run as the admin broker. */
export const BROKER_SWITCH = '--fuyplex-admin-broker'

/** What the broker starts: built by Fuyplex exactly as for a normal terminal. */
export interface SpawnSpec {
  file: string
  args: string[]
  cwd: string
  env: Record<string, string>
  cols: number
  rows: number
}

/** Fuyplex → broker. */
export type ToBroker =
  | ({ t: 'spawn' } & SpawnSpec)
  | { t: 'input'; d: string }
  | { t: 'resize'; cols: number; rows: number }
  | { t: 'kill' }

/** Broker → Fuyplex. */
export type FromBroker =
  | { t: 'hello'; token: string }
  | { t: 'data'; d: string }
  | { t: 'exit'; code: number | null }
  | { t: 'error'; message: string }

export const encode = (m: ToBroker | FromBroker): string => JSON.stringify(m) + '\n'

/** Splits a byte stream into JSON lines; a line over `max` bytes ends the stream. */
export function lineReader(
  onMessage: (m: unknown) => void,
  onBad: () => void,
  max = 4 * 1024 * 1024
): (chunk: Buffer | string) => void {
  let buf = ''
  let dead = false
  return (chunk) => {
    if (dead) return
    buf += chunk.toString()
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + 1)
      if (line === '') continue
      let m: unknown
      try {
        m = JSON.parse(line)
      } catch {
        dead = true
        return onBad()
      }
      onMessage(m)
      if (dead) return
    }
    if (buf.length > max) {
      dead = true
      onBad()
    }
  }
}

const PIPE_ID = /^fuyplex-admin-[0-9a-f]{32}$/
const TOKEN = /^[0-9a-f]{64}$/

/** A fresh pipe address: a Windows named pipe, or a socket file elsewhere (unit tests). */
export function newPipe(platform: NodeJS.Platform = process.platform): string {
  const id = `fuyplex-admin-${randomBytes(16).toString('hex')}`
  return platform === 'win32' ? `\\\\.\\pipe\\${id}` : path.join(os.tmpdir(), `${id}.sock`)
}

/** True for an address newPipe can produce: the broker connects nowhere else. */
export function isBrokerPipe(p: string): boolean {
  const win = /^\\\\\.\\pipe\\(.+)$/.exec(p)
  if (win) return PIPE_ID.test(win[1])
  return (
    path.isAbsolute(p) && path.extname(p) === '.sock' && PIPE_ID.test(path.basename(p, '.sock'))
  )
}

export const isBrokerToken = (t: string): boolean => TOKEN.test(t)

/**
 * PowerShell that starts the broker through UAC, hidden: exit 0 when it started,
 * ELEVATE_CANCELLED_EXIT when the prompt was declined, 1 otherwise.
 * `elevate: false` starts it without UAC (tests only).
 */
export function brokerLaunchScript(exe: string, args: string[], elevate = true): string {
  return elevateScript({ value: exe, args }, undefined, { hidden: true, elevate })
}

export interface ElevatedDeps {
  /** Starts the broker with these arguments; resolves 0 started, ELEVATE_CANCELLED_EXIT declined. */
  launch(args: string[]): Promise<number>
  pipe?: string
  /** How long the broker has to connect after UAC. */
  connectTimeoutMs?: number
}

/** Fuyplex.exe (or electron.exe and the app folder in development) as the broker. */
export function defaultLaunch(
  exe: string,
  preArgs: string[],
  elevate = true,
  run: RunPs = runPowerShell
): ElevatedDeps['launch'] {
  return (args) => run(brokerLaunchScript(exe, [...preArgs, ...args], elevate))
}

const dim = (s: string): string => `\x1b[2m[fuyplex] ${s}\x1b[0m\r\n`

/** Most input kept while UAC is open; more is dropped rather than held without end. */
const MAX_QUEUED = 64 * 1024

/**
 * A terminal session run by the admin broker. It behaves like a normal pty session;
 * until UAC is answered it shows a waiting line and keeps typed input.
 */
export function createElevatedSession(spec: SpawnSpec, deps: ElevatedDeps): Session {
  const dataCbs: Array<(d: string) => void> = []
  const exitCbs: Array<(code: number | null) => void> = []
  const early: string[] = []
  let exited: { code: number | null } | null = null
  let queued = ''
  let size = { cols: spec.cols, rows: spec.rows }
  let sock: net.Socket | null = null
  let live = false
  let timer: NodeJS.Timeout | null = null
  const token = randomBytes(32).toString('hex')
  const pipe = deps.pipe ?? newPipe()

  const emit = (d: string): void => {
    if (dataCbs.length === 0) early.push(d)
    else for (const cb of dataCbs) cb(d)
  }
  const finish = (code: number | null): void => {
    if (exited) return
    exited = { code }
    if (timer) clearTimeout(timer)
    server.close()
    // end, not destroy: a last kill message still reaches the broker.
    sock?.end()
    for (const cb of exitCbs) cb(code)
  }
  /** The message stays in the tab: no exit code, so the pane is kept (see onPaneExit). */
  const fail = (message: string): void => {
    if (exited) return
    emit(dim(message))
    finish(null)
  }
  const send = (m: ToBroker): void => {
    if (sock && live && !sock.destroyed) sock.write(encode(m))
  }

  const server = net.createServer((s) => {
    // Until the token arrives nothing is sent: a stranger learns nothing and is dropped.
    if (live || exited) return void s.destroy()
    const helloTimer = setTimeout(() => s.destroy(), 10_000)
    let authed = false
    const read = lineReader(
      (raw) => {
        const m = raw as FromBroker
        if (!authed) {
          clearTimeout(helloTimer)
          const ok =
            m?.t === 'hello' &&
            typeof m.token === 'string' &&
            m.token.length === token.length &&
            timingSafeEqual(Buffer.from(m.token), Buffer.from(token))
          if (!ok || live || exited) return void s.destroy()
          authed = true
          live = true
          sock = s
          if (timer) clearTimeout(timer)
          // No one else can connect from here on.
          server.close()
          s.write(encode({ t: 'spawn', ...spec, ...size }))
          if (queued) {
            s.write(encode({ t: 'input', d: queued }))
            queued = ''
          }
          return
        }
        if (m?.t === 'data' && typeof m.d === 'string') emit(m.d)
        else if (m?.t === 'exit') finish(typeof m.code === 'number' ? m.code : null)
        else if (m?.t === 'error' && typeof m.message === 'string') fail(m.message)
      },
      () => s.destroy()
    )
    s.on('data', read)
    s.on('error', () => {})
    s.on('close', () => {
      clearTimeout(helloTimer)
      if (s === sock) {
        if (!exited) emit(dim('administrator terminal closed'))
        finish(null)
      }
    })
  })
  server.on('error', (err) => fail(`could not open the administrator terminal (${err.message})`))

  emit(dim('waiting for administrator approval (UAC)…'))
  server.listen(pipe, () => {
    if (exited) {
      server.close()
      return
    }
    deps.launch([BROKER_SWITCH, pipe, token]).then(
      (code) => {
        if (exited || live) return
        if (code === ELEVATE_CANCELLED_EXIT) {
          emit(dim('administrator terminal cancelled'))
          return finish(ADMIN_DECLINED_EXIT)
        }
        if (code !== 0) return fail('could not start the administrator terminal')
        timer = setTimeout(
          () => fail('the administrator terminal did not start in time'),
          deps.connectTimeoutMs ?? 60_000
        )
      },
      () => fail('could not start the administrator terminal')
    )
  })

  return {
    write: (d) => {
      if (exited) return
      if (live) send({ t: 'input', d })
      else if (queued.length + d.length <= MAX_QUEUED) queued += d
    },
    resize: (cols, rows) => {
      size = { cols, rows }
      send({ t: 'resize', cols, rows })
    },
    close: () => {
      if (exited) return
      if (live) send({ t: 'kill' })
      finish(null)
    },
    onData: (cb) => {
      dataCbs.push(cb)
      for (const d of early.splice(0)) cb(d)
    },
    onExit: (cb) => {
      exitCbs.push(cb)
      if (exited) cb(exited.code)
    }
  }
}
