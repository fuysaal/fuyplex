/**
 * Hosts set to "Connect with Windows OpenSSH": the terminal runs ssh.exe in a pty and
 * SFTP speaks to `ssh.exe -s … sftp` over its stdin/stdout. OpenSSH then does the login
 * itself, so SSH certificates and security keys (FIDO2 / YubiKey) work.
 *
 * Prompts: in a terminal ssh.exe asks in the terminal. For SFTP there is no terminal,
 * so ssh.exe runs an askpass helper (SSH_ASKPASS) that hands the question to Fuyplex
 * over a named pipe and the password dialog answers it. The helper is a .cmd file,
 * and cmd.exe cuts an argument at its first line break: ssh's multi-line host-key
 * question would arrive cut. So SFTP never asks about host keys: Fuyplex checks the
 * key itself first (trustForOpenSsh) and ssh.exe runs with StrictHostKeyChecking=yes.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import type { SFTPWrapper } from 'ssh2'
import type * as NodePty from 'node-pty'
import type { AuthKind, Forward, ProxySpec } from '../../shared/types'
import type { AuthPrompt } from '../../shared/types'
import type { Session } from './types'
import { startInCommand } from './ssh'

export interface SystemSshTarget {
  host: string
  port: number
  username: string
  auth: AuthKind | 'auto'
  keyPath: string | null
  jump?: SystemSshTarget | null
  forwards?: Forward[]
  /** Forward X11 (the DISPLAY comes from the environment). */
  x11?: boolean | string | null
  agentForward?: boolean
  proxy?: ProxySpec | null
}

/**
 * ssh.exe has no SOCKS or HTTP client, only ProxyCommand: this small Node script is
 * that command. It connects through the proxy to %h:%p and then carries ssh's
 * stdin/stdout. Started as Fuyplex's own executable in Node mode (ELECTRON_RUN_AS_NODE).
 */
export const PROXY_HELPER_JS = `'use strict'
const net = require('net')
const [type, proxyHost, proxyPort, host, port] = process.argv.slice(2)
const fail = (m) => { process.stderr.write('Fuyplex proxy: ' + m + '\\n'); process.exit(1) }
const s = net.connect(Number(proxyPort), proxyHost)
s.setTimeout(20000, () => fail('the proxy did not answer'))
s.on('error', (e) => fail('cannot reach the proxy ' + proxyHost + ':' + proxyPort + ' (' + e.code + ')'))
let buf = Buffer.alloc(0)
let stage = 0
const target = host.includes(':') ? '[' + host + ']:' + port : host + ':' + port
const ready = (rest) => {
  s.removeListener('data', onData)
  s.setTimeout(0)
  if (rest.length) process.stdout.write(rest)
  process.stdin.pipe(s)
  s.pipe(process.stdout)
  s.on('end', () => process.exit(0))
  s.on('close', () => process.exit(0))
  process.stdin.on('end', () => s.end())
}
const onData = (d) => {
  buf = Buffer.concat([buf, d])
  if (type === 'http') {
    const i = buf.indexOf('\\r\\n\\r\\n')
    if (i < 0) return
    const m = /^HTTP\\/1\\.[01] (\\d{3})/.exec(buf.subarray(0, i).toString('latin1'))
    if (!m || m[1] !== '200') fail(m && m[1] === '407' ? 'the HTTP proxy wants a login' : 'the HTTP proxy answered ' + (m ? m[1] : 'something unexpected'))
    return ready(buf.subarray(i + 4))
  }
  if (stage === 0) {
    if (buf.length < 2) return
    if (buf[0] !== 5 || buf[1] !== 0) fail('the SOCKS proxy wants a login')
    buf = buf.subarray(2)
    stage = 1
    const name = Buffer.from(host, 'utf8')
    s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([Number(port) >> 8, Number(port) & 255])]))
  }
  if (buf.length < 5) return
  const len = buf[3] === 1 ? 4 : buf[3] === 4 ? 16 : buf[3] === 3 ? 1 + buf[4] : -1
  if (len < 0) fail('the SOCKS proxy sent something unexpected')
  if (buf.length < 4 + len + 2) return
  if (buf[1] !== 0) fail('the SOCKS proxy refused (code ' + buf[1] + ')')
  ready(buf.subarray(4 + len + 2))
}
s.on('data', onData)
s.on('connect', () => {
  if (type === 'http') s.write('CONNECT ' + target + ' HTTP/1.1\\r\\nHost: ' + target + '\\r\\nUser-Agent: Fuyplex\\r\\n\\r\\n')
  else s.write(Buffer.from([5, 1, 0]))
})
`

/** Where the proxy helper is and what runs it; written on first use. */
export interface ProxyHelper {
  node: string
  script: string
}

export function writeProxyHelper(dir: string, node: string = process.execPath): ProxyHelper {
  fs.mkdirSync(dir, { recursive: true })
  const script = path.join(dir, 'proxy.js')
  fs.writeFileSync(script, PROXY_HELPER_JS)
  return { node, script }
}

/** Environment ssh.exe needs so the helper runs as Node, not as a second Fuyplex. */
export const PROXY_HELPER_ENV = { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' }

/** A value ssh would take as an option, or that breaks a -J list. */
const unsafe = (v: string): boolean => v.startsWith('-') || /[\s,\0]/.test(v)

function hop(t: SystemSshTarget): string {
  if (unsafe(t.host) || unsafe(t.username)) throw new Error('INVALID_ARGS')
  const host = t.host.includes(':') ? `[${t.host}]` : t.host
  return `${t.username ? t.username + '@' : ''}${host}:${t.port}`
}

/** Jump hosts closest first, as ssh -J wants them. */
function jumpList(t: SystemSshTarget | null | undefined): string[] {
  return t ? [...jumpList(t.jump), hop(t)] : []
}

/**
 * Arguments for ssh.exe. 'terminal' gets a tty, tunnels, X11 and agent forwarding;
 * 'sftp' only the subsystem. Throws INVALID_ARGS for names ssh would read as options
 * and PROXY_UNSUPPORTED for a SOCKS/HTTP proxy without the helper, or with jump hosts
 * (ssh -J starts its own ssh for the jump, which cannot be given the proxy).
 */
export function systemSshArgs(
  t: SystemSshTarget,
  mode: 'terminal' | 'sftp',
  startIn?: string,
  helper?: ProxyHelper | null
): string[] {
  if (unsafe(t.host) || unsafe(t.username)) throw new Error('INVALID_ARGS')
  if (t.port < 1 || t.port > 65535 || !Number.isInteger(t.port)) throw new Error('INVALID_ARGS')
  const a: string[] = ['-p', String(t.port)]
  if (t.username) a.push('-l', t.username)
  a.push('-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3')
  if (t.auth === 'key' && t.keyPath) a.push('-i', t.keyPath)
  if (t.auth === 'password' || t.auth === 'interactive')
    a.push('-o', 'PreferredAuthentications=keyboard-interactive,password')
  // Kerberos: the Windows sign-in's ticket (SSPI); never handed on to the server.
  if (t.auth === 'kerberos')
    a.push(
      '-o',
      'GSSAPIAuthentication=yes',
      '-o',
      'GSSAPIDelegateCredentials=no',
      '-o',
      'PreferredAuthentications=gssapi-with-mic,keyboard-interactive,password'
    )
  const jumps = jumpList(t.jump)
  if (jumps.length > 0) {
    // Never connect directly when the user asked for a proxy.
    if (t.proxy) throw new Error('PROXY_WITH_JUMP')
    a.push('-J', jumps.join(','))
  } else if (t.proxy?.type === 'command') {
    a.push('-o', `ProxyCommand=${t.proxy.command}`)
  } else if (t.proxy) {
    if (!helper) throw new Error('PROXY_UNSUPPORTED')
    if (unsafe(t.proxy.host)) throw new Error('INVALID_ARGS')
    const q = (v: string): string => `"${v}"`
    a.push(
      '-o',
      `ProxyCommand=${q(helper.node)} ${q(helper.script)} ${t.proxy.type} ${t.proxy.host} ${t.proxy.port} %h %p`
    )
  }
  if (mode === 'sftp') {
    // No terminal, no agent and no tunnels on the file connection.
    // Host keys were checked before (trustForOpenSsh): ssh must never ask here.
    a.push('-o', 'StrictHostKeyChecking=yes', '-o', 'NumberOfPasswordPrompts=3')
    a.push('-a', '-x', '-o', 'ClearAllForwardings=yes', '-s', t.host, 'sftp')
    return a
  }
  a.push('-t', t.agentForward ? '-A' : '-a')
  if (t.x11) a.push('-X')
  for (const f of t.forwards ?? []) {
    if (f.type === 'L') a.push('-L', `127.0.0.1:${f.bindPort}:${f.host}:${f.port}`)
    else if (f.type === 'R') a.push('-R', `${f.bindPort}:${f.host}:${f.port}`)
    else a.push('-D', `127.0.0.1:${f.bindPort}`)
  }
  a.push(t.host)
  if (startIn !== undefined) a.push(startInCommand(startIn))
  return a
}

/** ssh.exe that ships with Windows (OpenSSH 8.9+ can use security keys), else one on PATH. */
export function findSshExe(env: NodeJS.ProcessEnv = process.env): string | null {
  const root = env.SystemRoot ?? 'C:\\Windows'
  const own = path.win32.join(root, 'System32', 'OpenSSH', 'ssh.exe')
  if (fs.existsSync(own)) return own
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter)) {
    const p = path.join(dir, process.platform === 'win32' ? 'ssh.exe' : 'ssh')
    if (dir && fs.existsSync(p)) return p
  }
  return null
}

// ---------------------------------------------------------------------------------
// Terminal

/** ssh exits with 255 when the connection fails or drops: a reconnect may help. */
const SSH_CONNECTION_ERROR = 255

export function createSystemSshSession(opts: {
  ssh: string
  args: string[]
  cols: number
  rows: number
  x11Display?: string | null
  pty: typeof NodePty
  /** SFTP over a second ssh.exe to the same host. */
  openSftp?: () => Promise<SFTPWrapper>
  /** More environment for ssh.exe (the proxy helper's). */
  env?: Record<string, string>
}): Session {
  const pty = opts.pty.spawn(opts.ssh, opts.args, {
    name: 'xterm-256color',
    cols: opts.cols,
    rows: opts.rows,
    cwd: os.homedir(),
    env: {
      ...process.env,
      ...opts.env,
      // After opts.env: the askpass environment sets a placeholder DISPLAY of its own.
      ...(opts.x11Display ? { DISPLAY: opts.x11Display } : {}),
      TERM: 'xterm-256color'
    } as Record<string, string>
  })
  return {
    write: (d) => {
      try {
        pty.write(d)
      } catch {
        /* already gone */
      }
    },
    resize: (c, r) => {
      try {
        pty.resize(c, r)
      } catch {
        /* already gone */
      }
    },
    close: () => {
      try {
        pty.kill()
      } catch {
        /* already exited */
      }
    },
    onData: (cb) => {
      pty.onData(cb)
    },
    // null = dropped (the tab may reconnect); any other code ends the tab normally.
    onExit: (cb) => {
      pty.onExit((e) => cb(e.exitCode === SSH_CONNECTION_ERROR ? null : e.exitCode))
    },
    ...(opts.openSftp ? { openSftp: opts.openSftp } : {})
  }
}

// ---------------------------------------------------------------------------------
// Askpass: questions from an ssh.exe that has no terminal

export interface AskpassQuestion {
  prompt: string
  /** ssh wants "yes" or "no" (SSH_ASKPASS_PROMPT=confirm). */
  confirm: boolean
}

/** What a question needs from the user. */
export type AskpassKind = { kind: 'secret'; echo: boolean } | { kind: 'refuse' }

/**
 * Reads ssh's question. Host-key and other yes/no questions are refused (the key is
 * checked before ssh starts, and a cut question must never be answered); anything else
 * is a secret (password, passphrase, PIN) or a plain answer.
 */
export function classifyAskpass(q: AskpassQuestion): AskpassKind {
  if (q.confirm || /yes\/no|type 'yes'|authenticity of host|fingerprint/i.test(q.prompt))
    return { kind: 'refuse' }
  return { kind: 'secret', echo: !/password|passphrase|pin\b|secret|otp|code/i.test(q.prompt) }
}

/** Questions one ssh.exe may ask before it is refused: a loop must never ask forever. */
export const MAX_ASKPASS_QUESTIONS = 6

/** The helper ssh.exe starts; its own Fuyplex (as Node) asks the app over the pipe. */
const HELPER_JS = `'use strict'
const net = require('net')
const prompt = process.argv.slice(2).join(' ')
// "none": only a notice (touch your security key); nothing to answer.
if (process.env.SSH_ASKPASS_PROMPT === 'none') process.exit(0)
const s = net.connect(process.env.FUYPLEX_ASKPASS_PIPE, () => {
  s.write(JSON.stringify({
    token: process.env.FUYPLEX_ASKPASS_TOKEN,
    prompt,
    confirm: process.env.SSH_ASKPASS_PROMPT === 'confirm'
  }) + '\\n')
})
let buf = ''
s.on('data', (d) => (buf += d))
s.on('end', () => {
  try {
    const r = JSON.parse(buf)
    if (r && r.ok === true && typeof r.value === 'string') {
      process.stdout.write(r.value + '\\n')
      process.exit(0)
    }
  } catch {}
  process.exit(1)
})
s.on('error', () => process.exit(1))
`

export type AskpassAnswer = (q: AskpassQuestion) => Promise<string | null>

/**
 * One named pipe for every SFTP connection; each ssh.exe gets its own random token,
 * so a program that finds the pipe cannot ask questions in another one's name.
 */
export class AskpassServer {
  private server: net.Server | null = null
  private readonly pipe = `\\\\.\\pipe\\fuyplex-askpass-${randomBytes(12).toString('hex')}`
  private readonly askers = new Map<string, { ask: AskpassAnswer; asked: number }>()
  private files: { cmd: string } | null = null

  constructor(
    private readonly dir: string,
    private readonly node: string = process.execPath
  ) {}

  private ensure(): { cmd: string } {
    if (!this.server) {
      this.server = net.createServer((sock) => this.serve(sock))
      this.server.listen(this.pipe)
      this.server.on('error', (err) => console.error('askpass pipe', err))
    }
    if (!this.files) {
      fs.mkdirSync(this.dir, { recursive: true })
      const js = path.join(this.dir, 'askpass.js')
      const cmd = path.join(this.dir, 'askpass.cmd')
      fs.writeFileSync(js, HELPER_JS)
      fs.writeFileSync(cmd, `@echo off\r\n"${this.node}" "${js}" %*\r\n`)
      this.files = { cmd }
    }
    return this.files
  }

  private serve(sock: net.Socket): void {
    let buf = ''
    sock.setEncoding('utf8')
    sock.on('error', () => {})
    const reply = (value: string | null): void => {
      sock.end(JSON.stringify(value === null ? { ok: false } : { ok: true, value }))
    }
    sock.on('data', (d: string) => {
      buf += d
      if (buf.length > 8192) return sock.destroy()
      const nl = buf.indexOf('\n')
      if (nl < 0) return
      let q: { token?: unknown; prompt?: unknown; confirm?: unknown }
      try {
        q = JSON.parse(buf.slice(0, nl))
      } catch {
        return sock.destroy()
      }
      const entry = typeof q.token === 'string' ? this.askers.get(q.token) : undefined
      if (!entry || typeof q.prompt !== 'string' || ++entry.asked > MAX_ASKPASS_QUESTIONS)
        return reply(null)
      const ask = entry.ask
      ask({ prompt: q.prompt.slice(0, 2000), confirm: q.confirm === true }).then(reply, () =>
        reply(null)
      )
    })
  }

  /** Environment for one ssh.exe; `release` forgets its token. */
  register(ask: AskpassAnswer): { env: Record<string, string>; release(): void } {
    const { cmd } = this.ensure()
    const token = randomBytes(24).toString('hex')
    this.askers.set(token, { ask, asked: 0 })
    return {
      env: {
        SSH_ASKPASS: cmd,
        SSH_ASKPASS_REQUIRE: 'force',
        // The helper is this app's own executable, started as Node, without any
        // inspector or preload options this process was started with.
        ELECTRON_RUN_AS_NODE: '1',
        NODE_OPTIONS: '',
        FUYPLEX_ASKPASS_PIPE: this.pipe,
        FUYPLEX_ASKPASS_TOKEN: token,
        // ssh only uses askpass with a DISPLAY set on some builds.
        DISPLAY: process.env.DISPLAY ?? 'fuyplex:0'
      },
      release: () => this.askers.delete(token)
    }
  }

  close(): void {
    this.server?.close()
    this.server = null
    this.askers.clear()
  }
}

/**
 * Turns askpass questions into Fuyplex's password dialog. With `secretFrom` (a password
 * manager), the first hidden question (password or key passphrase) is answered from it;
 * if that fails, or ssh asks again (wrong password), the dialog asks instead. Behind a
 * jump host the jump's ssh asks first: then only the target's own "user@host's password"
 * question gets the secret, so it never goes to the jump server.
 */
export function askpassVia(
  t: { host: string; port: number; username?: string; jump?: unknown },
  ui: { secret(p: AuthPrompt): Promise<string | null> },
  secretFrom?: (() => Promise<string>) | null
): AskpassAnswer {
  let managerTried = false
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const ownPrompt = new RegExp(`^${esc(t.username ?? '')}@${esc(t.host)}'s password:\\s*$`, 'i')
  return async (q) => {
    const c = classifyAskpass(q)
    if (c.kind === 'refuse') return null
    let note = ''
    const forTarget = !t.jump || ownPrompt.test(q.prompt.trim() + ' ')
    if (secretFrom && !c.echo && !managerTried && forTarget && !/\bpin\b/i.test(q.prompt)) {
      managerTried = true
      try {
        return await secretFrom()
      } catch (e) {
        note = ` (password manager: ${e instanceof Error ? e.message : String(e)})`
      }
    }
    return ui.secret({
      title: `${t.host}:${t.port}`,
      prompt: q.prompt.trim().replace(/:\s*$/, '') + note,
      echo: c.echo
    })
  }
}

// ---------------------------------------------------------------------------------
// SFTP over ssh.exe's stdin/stdout

interface SftpCtor {
  new (
    client: unknown,
    chanInfo: unknown,
    cfg: unknown
  ): SFTPWrapper & {
    push(d: Buffer | null): void
    _init(): void
  }
}

/** Last lines ssh wrote to stderr: the reason when it fails. */
const lastLines = (s: string): string =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-2)
    .join(' ')

export class SystemSshError extends Error {}

export const OPENSSH_MISSING_TEXT =
  'Windows OpenSSH (ssh.exe) was not found: add the "OpenSSH Client" optional feature in Windows Settings'

/**
 * Starts `ssh.exe … -s host sftp` and runs ssh2's SFTP client over its pipes. Resolves
 * once the server answered SFTP's version; rejects with ssh's own error text.
 */
export function openSystemSftp(
  ssh: string,
  args: string[],
  env: Record<string, string>,
  onEnd: () => void = () => {},
  spawnFn: typeof spawn = spawn,
  /** Aborted when the user cancels a question: ssh is stopped instead of waiting. */
  signal?: AbortSignal
): Promise<SFTPWrapper> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { SFTP } = require('ssh2/lib/protocol/SFTP.js') as { SFTP: SftpCtor }
  return new Promise((resolve, reject) => {
    let proc: ChildProcess
    try {
      proc = spawnFn(ssh, args, {
        env: { ...process.env, ...env },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      })
    } catch (err) {
      onEnd()
      return reject(err)
    }
    let stderr = ''
    let ready = false
    const protocol = {
      _remoteIdentRaw: undefined,
      channelData: (_id: number, data: Buffer) => {
        if (proc.stdin?.writable) proc.stdin.write(data)
      },
      channelClose: () => {
        proc.stdin?.end()
        setTimeout(() => proc.kill(), 2000).unref?.()
      },
      channelEOF: () => proc.stdin?.end()
    }
    // A local pipe has no SSH window: unlimited, in packets OpenSSH accepts.
    const side = (): { id: number; state: string; window: number; packetSize: number } => ({
      id: 0,
      state: 'open',
      window: Infinity,
      packetSize: 32768
    })
    const sftp = new SFTP(
      { _protocol: protocol },
      { type: 'session', incoming: side(), outgoing: side() },
      {}
    )
    proc.stdout!.on('data', (d: Buffer) => sftp.push(d))
    signal?.addEventListener('abort', () => {
      if (!ready) proc.kill()
    })
    proc.stderr!.setEncoding('utf8')
    proc.stderr!.on('data', (d: string) => {
      if (stderr.length < 16384) stderr += d
    })
    sftp.once('ready', () => {
      ready = true
      resolve(sftp)
    })
    proc.on('error', (err) => {
      if (!ready) reject(err)
    })
    proc.on('close', (code) => {
      onEnd()
      sftp.push(null)
      sftp.emit('close')
      if (!ready)
        reject(
          new SystemSshError(
            signal?.aborted
              ? 'cancelled'
              : lastLines(stderr) || `ssh.exe ended (code ${code ?? '?'})`
          )
        )
    })
    sftp._init()
  })
}

// ---------------------------------------------------------------------------------
// Host keys for SFTP: checked by Fuyplex before ssh.exe starts

/** The name OpenSSH files a host under: host, or [host]:port off port 22. */
export const knownHostsName = (host: string, port: number): string =>
  port === 22 ? host : `[${host}]:${port}`

/** OpenSSH's own known_hosts. */
export const userKnownHosts = (): string => path.join(os.homedir(), '.ssh', 'known_hosts')

/** True when OpenSSH already has a key for the host (hashed lines included). */
export function knownToOpenSsh(
  keygen: string,
  file: string,
  host: string,
  port: number,
  spawnFn: typeof spawn = spawn
): Promise<boolean> {
  if (!fs.existsSync(file)) return Promise.resolve(false)
  return new Promise((resolve) => {
    const p = spawnFn(keygen, ['-F', knownHostsName(host, port), '-f', file], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    let out = ''
    p.stdout!.on('data', (d: Buffer) => (out += d.toString()))
    p.on('error', () => resolve(false))
    p.on('close', (code) => resolve(code === 0 && out.trim() !== ''))
  })
}

/** The known_hosts line for a host key blob (type, then the key, as OpenSSH writes it). */
export function knownHostsLine(host: string, port: number, key: Buffer): string {
  const len = key.readUInt32BE(0)
  const type = key.subarray(4, 4 + len).toString('ascii')
  if (!/^[a-z0-9@.-]+$/i.test(type)) throw new Error('INVALID_ARGS')
  return `${knownHostsName(host, port)} ${type} ${key.toString('base64')}`
}

/**
 * Makes sure OpenSSH knows the server's key before an SFTP connection: when it does
 * not, the key is fetched, `decide` asks the user (or finds it in Fuyplex's own list),
 * and the key is added to OpenSSH's known_hosts (`probe` goes through the host's
 * proxy). A host behind a jump host must have its key trusted in a terminal first.
 */
export async function trustForOpenSsh(
  t: { host: string; port: number; jump?: unknown; proxy?: unknown },
  d: {
    keygen: string
    file: string
    probe(host: string, port: number): Promise<Buffer>
    decide(key: Buffer): Promise<boolean>
    spawnFn?: typeof spawn
  }
): Promise<void> {
  if (await knownToOpenSsh(d.keygen, d.file, t.host, t.port, d.spawnFn)) return
  if (t.jump)
    throw new SystemSshError(
      'open a terminal to this host once and accept its key there; SFTP then connects'
    )
  const key = await d.probe(t.host, t.port)
  if (!(await d.decide(key))) throw new SystemSshError('the server key was not accepted')
  fs.mkdirSync(path.dirname(d.file), { recursive: true })
  const prev = fs.existsSync(d.file) ? fs.readFileSync(d.file, 'utf8') : ''
  const sep = prev === '' || prev.endsWith('\n') ? '' : '\n'
  fs.appendFileSync(d.file, `${sep}${knownHostsLine(t.host, t.port, key)}\n`)
}

/** Reads the server's host key without logging in. */
export function probeHostKey(
  host: string,
  port: number,
  timeoutMs = 10000,
  sock?: import('node:stream').Duplex
): Promise<Buffer> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Client } = require('ssh2') as typeof import('ssh2')
  return new Promise((resolve, reject) => {
    const c = new Client()
    let key: Buffer | null = null
    const done = (): void => {
      clearTimeout(timer)
      c.end()
      if (key) resolve(key)
      else reject(new SystemSshError(`cannot reach ${host}:${port}`))
    }
    const timer = setTimeout(done, timeoutMs)
    c.on('error', done)
    c.on('close', done)
    try {
      c.connect({
        host,
        port,
        ...(sock ? { sock } : {}),
        username: 'fuyplex-key-check',
        readyTimeout: timeoutMs,
        hostVerifier: (k: Buffer) => {
          key = Buffer.from(k)
          return false
        }
      })
    } catch {
      done()
    }
  })
}

/** ssh-keygen.exe next to ssh.exe. */
export const keygenFor = (ssh: string): string =>
  path.join(path.dirname(ssh), process.platform === 'win32' ? 'ssh-keygen.exe' : 'ssh-keygen')
