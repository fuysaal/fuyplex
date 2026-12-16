import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'
import { TerminalTransfer, type TransferUi } from '../transfer'
import {
  Client,
  utils,
  type AnyAuthMethod,
  type AuthenticationType,
  type BaseAgent,
  type ClientChannel,
  type KeyboardInteractiveCallback,
  type Prompt
} from 'ssh2'
import { fingerprint, type KnownHosts } from '../store/knownHosts'
import type { AuthKind, AuthPrompt, Forward, HostKeyPrompt } from '../../shared/types'
import type { Session } from './types'
import { openProxy } from './proxy'
import type { ProxySpec } from '../../shared/types'
import {
  auditBanner,
  auditNegotiation,
  offerCollector,
  type LoginFacts,
  type Negotiated,
  type ServerOffer
} from '../../shared/sshAudit'
import type { Duplex } from 'node:stream'
import { startForwards } from './tunnels'

export { OPENSSH_AGENT_PIPE as AGENT_PIPE } from './agents'
import { OPENSSH_AGENT_PIPE as AGENT_PIPE } from './agents'
/** Handshake + auth budget. Paused while a prompt waits for the user. */
export const READY_TIMEOUT_MS = 15000
const KEEPALIVE_MS = 30000

/** A prompt promise; brokers that can cancel attach the request id. */
export type PromptRequest<T> = Promise<T> & { requestId?: string }

export interface SshPrompts {
  verifyHostKey(p: HostKeyPrompt): PromptRequest<boolean>
  /** null = cancelled */
  askSecret(p: AuthPrompt): PromptRequest<string | null>
  /** Withdraw a pending request (resolves it as declined and closes the dialog). */
  cancel?(requestId: string): void
}

/** 'auto' = quick connect without a saved host (see quickConnectAuthSteps). */
export type SshAuth = AuthKind | 'auto'

/** Where and how to log in; shared by terminal and SFTP sessions. */
export interface SshTarget {
  host: string
  port: number
  username: string
  auth: SshAuth
  keyPath: string | null
  secret: string | null
  /**
   * The password or key passphrase from a password manager, fetched only when the
   * server (or the key) needs it. Its errors carry a message fit for the user.
   */
  secretFrom?: (() => Promise<string>) | null
  /** Connect through this host first (ProxyJump). */
  jump?: SshTarget | null
  /** Tunnels opened by terminal sessions once logged in. */
  forwards?: Forward[]
  /** X server ("localhost:0") for X11 forwarding; null/absent = off. */
  x11?: string | null
  /** First hop through a proxy (unused when `jump` is set). */
  proxy?: ProxySpec | null
  /**
   * SSH agent for agent logins and forwarding: a pipe path or an agent (Pageant).
   * undefined = the Windows OpenSSH agent when its pipe exists; null = none.
   */
  agent?: string | BaseAgent | null
  /** Let the server use the agent (ssh -A). Needs an agent. */
  agentForward?: boolean
  /** Connect with Windows OpenSSH (ssh.exe) instead of the built-in client. */
  systemSsh?: boolean
}

/** TCP port of an X display ("localhost:0" → 6000). */
export function x11Port(display: string): number | null {
  const m = /^(?:localhost|127\.0\.0\.1)?:(\d{1,2})(?:\.\d+)?$/.exec(display)
  return m ? 6000 + Number(m[1]) : null
}

export interface SshOptions extends SshTarget {
  cols: number
  rows: number
  /** Start the shell in this remote folder (a split of another pane). */
  startIn?: string
  /** Print an SSH security check (negotiated algorithms) when connected. */
  audit?: boolean
  /** With `audit`: also the hardening tips (default on). */
  auditTips?: boolean
  /** rz/sz (ZMODEM) and trz/tsz (trzsz) in the terminal: the file pickers to use. */
  transfer?: TransferUi | null
}

/** Usable as a start folder: absolute, and safe inside single quotes in sh and fish. */
export const isRemoteDir = (p: unknown): p is string =>
  // eslint-disable-next-line no-control-regex
  typeof p === 'string' && p.startsWith('/') && p.length <= 4096 && !/['\\\x00-\x1f]/.test(p)

/**
 * Shell command that starts the user's login shell in `dir`. Run through the
 * user's own shell (sh, bash, zsh or fish); a missing folder just stays at home.
 */
export const startInCommand = (dir: string): string => `cd '${dir}' 2>/dev/null; exec $SHELL -l`

/** Name of the variable that marks this terminal's processes on the server. */
const MARK_VAR = 'LC_FUYPLEX_TERM'

/**
 * sh script that prints the folder of the shell marked with `id` (its top
 * process, not a child it runs). Linux /proc only; prints nothing elsewhere.
 * Fed to `/bin/sh -s` so the user's own shell (fish, …) does not matter.
 */
export const cwdLookupCommand = (id: string): string =>
  `m='${MARK_VAR}=${id}'; for d in /proc/[0-9]*; do ` +
  `tr '\\0' '\\n' 2>/dev/null < $d/environ | grep -qx "$m" || continue; ` +
  `pp=$(sed -n 's/^PPid:[[:space:]]*//p' $d/status 2>/dev/null); ` +
  `tr '\\0' '\\n' 2>/dev/null < /proc/$pp/environ | grep -qx "$m" && continue; ` +
  `readlink $d/cwd && break; done`

const CWD_LOOKUP_MS = 3000

/** Callbacks of one SSH connection (see connectSsh). */
export interface SshLinkEvents {
  /** Progress text such as "connecting…". */
  info(text: string): void
  /** Short user-facing reason the connection failed; `ended` follows. */
  error(text: string): void
  /** Logged in; the caller opens its channel. */
  ready(client: Client): void
  /** Connection is over (exit code of the shell, or null). Fires once. */
  ended(code: number | null): void
  /**
   * Security check input, fired once just before `ready`: the agreed
   * algorithms, the server's full offer and login facts. Setting it also makes
   * the client probe the allowed auth methods with a "none" request first.
   */
  handshake?(n: Negotiated, offer: ServerOffer | undefined, login: LoginFacts): void
}

export interface SshLink {
  /** Ends the connection; `code` is passed to `ended`. */
  finish(code: number | null): void
  /** Reports `err` through `error` and ends the connection. */
  fail(err: unknown): void
  isFinished(): boolean
}

export interface SshDeps {
  knownHosts: KnownHosts
  prompts: SshPrompts
  readFile: (p: string) => Buffer
  exists?: (p: string) => boolean
  homeDir?: string
}

/** An error whose message is already the short user-facing text. */
export class SshFailure extends Error {}

export function describeSshError(err: unknown): string {
  if (err instanceof SshFailure) return err.message
  const e = (err ?? {}) as { code?: unknown; level?: unknown; message?: unknown }
  if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') return 'host not found'
  if (e.code === 'ECONNREFUSED') return 'connection refused'
  // Windows refuses the connection before it leaves: the server never sees it.
  if (e.code === 'EACCES')
    return 'this PC blocks connections to that address (EACCES). Usually a VPN or firewall does this: for a server on your own network turn on “Local network sharing” (allow LAN) in the VPN app'
  if (e.code === 'EHOSTUNREACH' || e.code === 'ENETUNREACH')
    return 'no route to this host (is it on?)'
  if (e.code === 'ETIMEDOUT' || e.level === 'client-timeout') return 'connection timed out'
  if (e.level === 'client-authentication') return 'authentication failed'
  return typeof e.message === 'string' && e.message ? e.message : String(err)
}

export interface AuthStep {
  /** Server-side method name, used to skip steps the server no longer allows. */
  method: AuthenticationType
  /** Resolves to the attempt, or null to skip this step. Throws SshFailure to abort. */
  run(): Promise<AnyAuthMethod | null>
}

export interface AuthContext {
  username: string
  host: string
  ask: (p: AuthPrompt) => Promise<string | null>
  abort: (err: Error) => void
  readFile: (p: string) => Buffer
}

const cancelled = (): SshFailure => new SshFailure('cancelled')

/** The password manager's answer; its failure ends the login with its message. */
async function fromManager(secretFrom: () => Promise<string>): Promise<string> {
  try {
    return await secretFrom()
  } catch (e) {
    throw new SshFailure(`password manager: ${e instanceof Error ? e.message : String(e)}`)
  }
}

function passwordStep(
  ctx: AuthContext,
  secret: string | null,
  secretFrom?: (() => Promise<string>) | null
): AuthStep {
  return {
    method: 'password',
    run: async () => {
      const password =
        secret ??
        (secretFrom ? await fromManager(secretFrom) : null) ??
        (await ctx.ask({
          title: 'Password',
          prompt: `Password for ${ctx.username}@${ctx.host}`,
          echo: false
        }))
      if (password === null) throw cancelled()
      return { type: 'password', username: ctx.username, password }
    }
  }
}

/**
 * Public key from a file. strict (saved host): unreadable key / cancelled passphrase abort.
 * Non-strict (quick connect): any problem skips the key.
 */
function keyStep(
  ctx: AuthContext,
  keyPath: string | null,
  secret: string | null,
  strict: boolean,
  secretFrom?: (() => Promise<string>) | null
): AuthStep {
  const skip = (err: SshFailure): null => {
    if (strict) throw err
    return null
  }
  return {
    method: 'publickey',
    run: async () => {
      if (keyPath === null) return skip(new SshFailure('cannot read key file'))
      let key: Buffer
      try {
        key = ctx.readFile(keyPath)
      } catch {
        return skip(new SshFailure('cannot read key file'))
      }
      const attempt = (passphrase?: string): AnyAuthMethod => ({
        type: 'publickey',
        username: ctx.username,
        key,
        passphrase
      })
      if (secret !== null && !(utils.parseKey(key, secret) instanceof Error)) return attempt(secret)
      const plain = utils.parseKey(key)
      if (!(plain instanceof Error)) return attempt()
      if (!/passphrase/i.test(plain.message)) return skip(new SshFailure('cannot read key file'))
      if (secretFrom) {
        const fromVault = await fromManager(secretFrom)
        if (utils.parseKey(key, fromVault) instanceof Error)
          return skip(new SshFailure('the password manager gave a wrong key passphrase'))
        return attempt(fromVault)
      }
      const passphrase = await ctx.ask({
        title: 'Key passphrase',
        prompt: `Passphrase for ${keyPath}`,
        echo: false
      })
      if (passphrase === null) return skip(cancelled())
      if (utils.parseKey(key, passphrase) instanceof Error) {
        return skip(new SshFailure('wrong key passphrase'))
      }
      return attempt(passphrase)
    }
  }
}

function agentStep(ctx: AuthContext, agent: string | BaseAgent): AuthStep {
  return {
    method: 'publickey',
    run: async () => ({ type: 'agent', username: ctx.username, agent }) as AnyAuthMethod
  }
}

function interactiveStep(ctx: AuthContext): AuthStep {
  return {
    method: 'keyboard-interactive',
    run: async () => ({
      type: 'keyboard-interactive',
      username: ctx.username,
      prompt: (
        name: string,
        _instructions: string,
        _lang: string,
        prompts: Prompt[],
        finish: KeyboardInteractiveCallback
      ) => {
        void (async () => {
          const answers: string[] = []
          for (const p of prompts) {
            const v = await ctx.ask({
              title: name || 'Authentication',
              prompt: p.prompt,
              echo: p.echo ?? false
            })
            if (v === null) return ctx.abort(cancelled())
            answers.push(v)
          }
          finish(answers)
        })().catch(ctx.abort)
      }
    })
  }
}

/**
 * Quick connect (no saved host): agent (if its pipe exists), ~/.ssh/id_ed25519, ~/.ssh/id_rsa
 * (if present; encrypted keys ask once, skipped on cancel), keyboard-interactive, password.
 */
export function quickConnectAuthSteps(
  ctx: AuthContext,
  env: { exists: (p: string) => boolean; homeDir: string },
  agent: string | BaseAgent | null = env.exists(AGENT_PIPE) ? AGENT_PIPE : null
): AuthStep[] {
  const steps: AuthStep[] = []
  if (agent) steps.push(agentStep(ctx, agent))
  for (const name of ['id_ed25519', 'id_rsa']) {
    const p = path.join(env.homeDir, '.ssh', name)
    if (env.exists(p)) steps.push(keyStep(ctx, p, null, false))
  }
  steps.push(interactiveStep(ctx), passwordStep(ctx, null))
  return steps
}

function savedHostAuthSteps(
  ctx: AuthContext,
  opts: SshTarget,
  agent: string | BaseAgent | null
): AuthStep[] {
  switch (opts.auth) {
    case 'password':
      return [passwordStep(ctx, opts.secret, opts.secretFrom)]
    case 'key':
      return [keyStep(ctx, opts.keyPath, opts.secret, true, opts.secretFrom)]
    case 'agent':
      if (agent) return [agentStep(ctx, agent)]
      return [
        {
          method: 'publickey',
          run: async () => {
            throw new SshFailure('no SSH agent is running (Settings > Features > SSH agent)')
          }
        }
      ]
    case 'interactive':
      return [interactiveStep(ctx)]
    case 'kerberos':
      // Saved Kerberos hosts go through Windows OpenSSH (savedSshTarget); never here.
      return [
        {
          method: 'none',
          run: async () => {
            throw new SshFailure('Kerberos logins use Windows OpenSSH')
          }
        }
      ]
    default:
      return []
  }
}

/**
 * One SSH connection with host-key verification, the auth steps and the connect
 * timeout. Terminal and SFTP sessions add their channel in `events.ready`.
 */
export function connectSsh(opts: SshTarget, deps: SshDeps, events: SshLinkEvents): SshLink {
  const { host, port, username } = opts
  const client = new Client()
  let finished = false
  let ready = false
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Reason set by us (e.g. host key refused) that wins over ssh2's generic error. */
  let reason: Error | null = null
  /** Connection to the jump host, when there is one. */
  let jumpLink: SshLink | null = null

  /** Ids of prompts this session is waiting on; cancelled when the session ends. */
  const pendingPrompts = new Set<string>()
  const tracked = <T>(req: PromptRequest<T>): Promise<T> => {
    const id = req.requestId
    if (id === undefined) return req
    pendingPrompts.add(id)
    return req.finally(() => pendingPrompts.delete(id))
  }

  const finish = (code: number | null): void => {
    if (finished) return
    finished = true
    clearTimeout(timer)
    for (const id of [...pendingPrompts]) deps.prompts.cancel?.(id)
    pendingPrompts.clear()
    events.ended(code)
    jumpLink?.finish(null)
    try {
      // Before the handshake finishes a polite end() would wait on the socket; drop it.
      if (ready) client.end()
      else client.destroy()
    } catch {
      /* already closed */
    }
  }

  const fail = (err: unknown): void => {
    if (finished) return
    events.error(describeSshError(err))
    finish(null)
  }

  const armTimer = (): void => {
    clearTimeout(timer)
    if (ready || finished) return
    timer = setTimeout(() => {
      fail(new SshFailure('connection timed out'))
      client.destroy()
    }, READY_TIMEOUT_MS)
  }

  /** Waiting for the user must not count against the connect timeout. */
  const paused = async <T>(fn: () => Promise<T>): Promise<T> => {
    clearTimeout(timer)
    try {
      return await fn()
    } finally {
      armTimer()
    }
  }

  const ctx: AuthContext = {
    username,
    host,
    ask: (p) => paused(() => tracked(deps.prompts.askSecret(p))),
    abort: fail,
    readFile: deps.readFile
  }
  const exists = deps.exists ?? fs.existsSync
  const agent = opts.agent !== undefined ? opts.agent : exists(AGENT_PIPE) ? AGENT_PIPE : null
  const steps =
    opts.auth === 'auto'
      ? quickConnectAuthSteps(ctx, { exists, homeDir: deps.homeDir ?? os.homedir() }, agent)
      : savedHostAuthSteps(ctx, opts, agent)

  let nextStep = 0
  // For the security check: what the server allows and what logged us in.
  const auditing = events.handshake !== undefined
  let probed = !auditing
  let allowedMethods: string[] | null = null
  let usedMethod: string | undefined
  const authHandler = (
    left: AuthenticationType[] | null,
    _partial: boolean,
    next: (a: AnyAuthMethod | false) => void
  ): void => {
    if (left && !allowedMethods) allowedMethods = [...left]
    // Like OpenSSH: a "none" request first returns the allowed methods (not counted as a failure).
    if (!probed) {
      probed = true
      usedMethod = 'none'
      return next({ type: 'none', username } as AnyAuthMethod)
    }
    void (async () => {
      while (nextStep < steps.length) {
        const step = steps[nextStep++]
        if (left && !left.includes(step.method)) continue
        const attempt = await step.run()
        if (finished) return
        if (attempt) {
          usedMethod = attempt.type === 'agent' ? 'publickey' : attempt.type
          return next(attempt)
        }
      }
      if (!finished) next(false)
    })().catch(fail)
  }

  const hostVerifier = (key: Buffer, verify: (ok: boolean) => void): void => {
    const fp = fingerprint(key)
    const state = deps.knownHosts.check(host, port, fp)
    if (state === 'match') return verify(true)
    if (state === 'changed') {
      const previous = deps.knownHosts.get(host, port)
      reason = new SshFailure(
        `HOST KEY CHANGED for ${host}:${port} — connection refused (was ${previous}, now ${fp})`
      )
      // Shown as a warning only; the answer is ignored.
      deps.prompts
        .verifyHostKey({ host, port, fingerprint: fp, kind: 'changed', previous })
        .catch(() => {})
      return verify(false)
    }
    paused(() =>
      tracked(
        deps.prompts.verifyHostKey({ host, port, fingerprint: fp, kind: 'new', previous: null })
      )
    ).then(
      (ok) => {
        // Session ended while the prompt was open: never trust the key.
        if (finished) return
        if (!ok) {
          reason = cancelled()
          return verify(false)
        }
        try {
          deps.knownHosts.trust(host, port, fp)
        } catch (err) {
          console.error('known_hosts write failed', err)
        }
        verify(true)
      },
      (err) => {
        reason = err instanceof Error ? err : new Error(String(err))
        verify(false)
      }
    )
  }

  const offer = auditing ? offerCollector() : null
  let negotiated: Negotiated | null = null

  const onReady = (): void => {
    ready = true
    clearTimeout(timer)
    if (negotiated && events.handshake) {
      try {
        events.handshake(negotiated, offer?.offer(), {
          username,
          methods: allowedMethods,
          usedMethod
        })
      } catch {
        /* audit must never break a connection */
      }
    }
    events.ready(client)
  }

  client.on(
    'handshake',
    (h: {
      kex: string
      serverHostKey: string
      cs: { cipher: string; mac: string }
      sc: { cipher: string; mac: string }
    }) => {
      // First handshake only; re-keys pick the same algorithms.
      negotiated ??= {
        kex: h.kex,
        hostKey: h.serverHostKey,
        cs: { cipher: h.cs.cipher, mac: h.cs.mac },
        sc: { cipher: h.sc.cipher, mac: h.sc.mac }
      }
    }
  )
  client.on('ready', onReady)
  client.on('error', (err: Error & { level?: string }) => {
    // Agent failures are not fatal: ssh2 moves on to the next auth method.
    if (err.level === 'agent') return
    fail(reason ?? err)
  })
  client.on('close', () => fail(reason ?? new SshFailure('connection closed')))

  const connect = (sock?: Duplex): void => {
    if (finished) return
    events.info(`${username}@${host}:${port} connecting…`)
    armTimer()
    try {
      client.connect({
        host,
        port,
        username,
        ...(sock ? { sock } : {}),
        // ssh2's own readyTimeout cannot be paused during prompts; READY_TIMEOUT_MS
        // (15000) is enforced by armTimer() instead.
        readyTimeout: 0,
        keepaliveInterval: KEEPALIVE_MS,
        hostVerifier,
        authHandler: authHandler as never,
        // Forwarding asks the agent for each request the server sends on this link.
        ...(opts.agentForward && agent ? { agent, agentForward: true } : {}),
        ...(offer ? { debug: (line: string) => offer.feed(line) } : {})
      })
    } catch (err) {
      fail(err)
    }
  }

  // Defer so the caller can attach onData/onExit before anything is emitted.
  setImmediate(() => {
    if (finished) return
    const jump = opts.jump
    if (!jump && opts.proxy) {
      const via =
        opts.proxy.type === 'command'
          ? 'proxy command'
          : `${opts.proxy.type} proxy ${opts.proxy.host}:${opts.proxy.port}`
      events.info(`via ${via}`)
      armTimer()
      openProxy(opts.proxy, host, port).then(
        (sock) => (finished ? sock.destroy() : connect(sock)),
        (err: Error) => fail(new SshFailure(`${via}: ${err.message}`))
      )
      return
    }
    if (!jump) return connect()
    // The jump host has its own prompts and timeout; ours starts once the tunnel is open.
    let jumpError: string | null = null
    // A jump host may have its own jump host; savedSshTarget bounds the chain.
    jumpLink = connectSsh({ ...jump, forwards: [] }, deps, {
      info: (t) => events.info(`via ${t}`),
      error: (t) => {
        jumpError = t
      },
      ended: () =>
        fail(new SshFailure(`jump host ${jump.host}: ${jumpError ?? 'connection closed'}`)),
      ready: (jc) => {
        jc.forwardOut('127.0.0.1', 0, host, port, (err, stream) => {
          if (err)
            return fail(new SshFailure(`jump host ${jump.host} could not reach ${host}:${port}`))
          connect(stream)
        })
      }
    })
  })

  return { finish, fail, isFinished: () => finished }
}

/**
 * Round trip of an SSH keepalive (keepalive@openssh.com, what OpenSSH's
 * ServerAliveInterval sends). ssh2 answers global requests in order through
 * client._callbacks; ours is queued like its own keepalive. null when unknown.
 */
export function sshLatency(client: Client, timeoutMs = 5000): Promise<number | null> {
  const c = client as unknown as { _callbacks?: Array<() => void>; _protocol?: { ping(): void } }
  if (!Array.isArray(c._callbacks) || typeof c._protocol?.ping !== 'function')
    return Promise.resolve(null)
  return new Promise((resolve) => {
    const t0 = performance.now()
    const timer = setTimeout(() => resolve(null), timeoutMs)
    c._callbacks!.push(() => {
      clearTimeout(timer)
      resolve(Math.round(performance.now() - t0))
    })
    try {
      c._protocol!.ping()
    } catch {
      clearTimeout(timer)
      resolve(null)
    }
  })
}

/** Interactive shell over SSH, shown in a terminal pane. */
export function createSshSession(opts: SshOptions, deps: SshDeps): Session {
  const dataCbs: Array<(d: string) => void> = []
  const exitCbs: Array<(code: number | null) => void> = []
  let stream: ClientChannel | null = null
  let exitCode: number | null = null
  let cols = opts.cols
  let rows = opts.rows

  const emitData = (d: string): void => {
    if (d) for (const cb of dataCbs) cb(d)
  }

  let stopForwards: (() => void) | null = null
  let client: Client | null = null
  let transfer: TerminalTransfer | null = null
  // Marks the shell's processes so the folder can be found (servers that accept
  // LC_* variables, as Debian and Ubuntu do by default).
  const mark = randomUUID()
  const onChannel = (err: Error | undefined, ch: ClientChannel): void => {
    if (err) return link.fail(err)
    if (link.isFinished()) {
      ch.close()
      return
    }
    stream = ch
    const out = new StringDecoder('utf8')
    const errOut = new StringDecoder('utf8')
    if (opts.transfer) {
      const t = new TerminalTransfer({
        toTerminal: (b) => emitData(out.write(b)),
        toServer: (b) => {
          if (!link.isFinished()) ch.write(b)
        },
        ui: opts.transfer,
        columns: cols
      })
      transfer = t
      ch.on('data', (b: Buffer) => t.fromServer(b))
    } else ch.on('data', (b: Buffer) => emitData(out.write(b)))
    ch.stderr.on('data', (b: Buffer) => emitData(errOut.write(b)))
    ch.on('exit', (code: unknown) => {
      if (typeof code === 'number') exitCode = code
    })
    ch.on('close', () => link.finish(exitCode ?? 0))
  }
  const link = connectSsh(opts, deps, {
    info: (t) => emitData(`\x1b[2m[fuyplex] ${t}\x1b[0m\r\n`),
    error: (t) => emitData(`\r\n\x1b[31m[fuyplex] ${t}\x1b[0m\r\n`),
    handshake: opts.audit
      ? (n, offer, login) => {
          const a = auditNegotiation(n, offer, login)
          emitData(auditBanner(opts.auditTips === false ? { ...a, tips: [] } : a))
        }
      : undefined,
    ended: (code) => {
      stopForwards?.()
      for (const cb of exitCbs) cb(code)
    },
    ready: (c) => {
      if (opts.forwards && opts.forwards.length > 0) {
        stopForwards = startForwards(
          c,
          opts.forwards,
          (text, ok) => emitData(`\x1b[${ok ? '2' : '33'}m[fuyplex] ${text}\x1b[0m\r\n`),
          `${opts.username}@${opts.host}:${opts.port}`
        )
      }
      const pty = { term: 'xterm-256color', cols, rows }
      const env = { [MARK_VAR]: mark }
      client = c
      // X11: programs on the server draw through the X server on this PC.
      const xport = opts.x11 ? x11Port(opts.x11) : null
      if (xport !== null) {
        c.on('x11', (_info, accept, reject) => {
          const sock = net.connect(xport, '127.0.0.1')
          sock.once('error', () => reject())
          sock.once('connect', () => {
            const ch = accept()
            sock.pipe(ch).pipe(sock)
            sock.on('error', () => ch.destroy())
            ch.on('error', () => sock.destroy())
            ch.on('close', () => sock.destroy())
          })
        })
      }
      const x11 = xport !== null ? { x11: true as const } : {}
      if (opts.startIn !== undefined && isRemoteDir(opts.startIn)) {
        c.exec(startInCommand(opts.startIn), { pty, env, ...x11 }, onChannel)
      } else {
        c.shell(pty, { env, ...x11 }, onChannel)
      }
    }
  })

  return {
    write: (d) => {
      if (!stream || link.isFinished()) return
      try {
        if (transfer) transfer.fromUser(d)
        else stream.write(d)
      } catch {
        /* channel gone */
      }
    },
    resize: (c, r) => {
      cols = c
      rows = r
      transfer?.setColumns(c)
      if (!stream || link.isFinished()) return
      try {
        stream.setWindow(r, c, 0, 0)
      } catch {
        /* channel gone */
      }
    },
    close: () => link.finish(null),
    onData: (cb) => {
      dataCbs.push(cb)
    },
    onExit: (cb) => {
      exitCbs.push(cb)
    },
    latency: () => (client ? sshLatency(client) : Promise.resolve(null)),
    openSftp: () =>
      new Promise((resolve, reject) => {
        const c = client
        if (!c || link.isFinished()) return reject(new Error('NOT_READY'))
        try {
          c.sftp((err, sftp) => (err ? reject(err) : resolve(sftp)))
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)))
        }
      }),
    cwd: () => {
      const c = client
      if (!c || link.isFinished()) return Promise.resolve(null)
      return new Promise((resolve) => {
        let out = ''
        const done = (v: string | null): void => {
          clearTimeout(timer)
          resolve(v)
        }
        const timer = setTimeout(() => done(null), CWD_LOOKUP_MS)
        try {
          c.exec('/bin/sh -s', (err, ch) => {
            if (err) return done(null)
            ch.end(cwdLookupCommand(mark) + '\n')
            ch.on('data', (b: Buffer) => {
              if (out.length < 8192) out += b.toString('utf8')
            })
            ch.stderr.resume()
            ch.on('close', () => {
              const dir = out.split('\n')[0].trim()
              done(isRemoteDir(dir) ? dir : null)
            })
          })
        } catch {
          done(null)
        }
      })
    }
  }
}
