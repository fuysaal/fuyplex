import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { Duplex } from 'node:stream'
import { OpenSSHAgent, type BaseAgent } from 'ssh2'
import type { SshAgentKind } from '../../shared/types'

/** Windows OpenSSH agent (the "OpenSSH Authentication Agent" service). */
export const OPENSSH_AGENT_PIPE = '\\\\.\\pipe\\openssh-ssh-agent'

/**
 * ssh2's helper that talks to Pageant through its shared-memory window message.
 * Inside the packaged app it is unpacked next to app.asar (electron-builder asarUnpack),
 * because Windows cannot start a program from inside an archive.
 */
export function pagentPath(): string {
  const p = path.join(path.dirname(require.resolve('ssh2/package.json')), 'util', 'pagent.exe')
  return p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
}

/**
 * One agent request per helper run: the helper reads a request on stdin, asks
 * Pageant, and writes the answer to stdout. Adapted from ssh2's PageantAgent (MIT),
 * which cannot be pointed at the unpacked helper.
 */
class PageantSocket extends Duplex {
  private buffer: Buffer | null = null
  private proc: ReturnType<typeof spawn> | undefined

  constructor(private exe: string) {
    super()
  }

  _read(): void {
    // Answers are pushed when the helper writes them.
  }

  _write(chunk: Buffer, _enc: BufferEncoding, cb: (err?: Error | null) => void): void {
    this.buffer = this.buffer ? Buffer.concat([this.buffer, chunk]) : chunk
    if (this.buffer.length < 4) return cb()
    const len = this.buffer.readUInt32BE(0)
    if (this.buffer.length - 4 < len) return cb()
    if (this.buffer.length > 4 + len) return cb(new Error('Unexpected multiple agent requests'))
    const data = this.buffer
    this.buffer = null
    let failed = false
    const proc = (this.proc = spawn(this.exe, [String(data.length)], { windowsHide: true }))
    proc.stdout!.on('data', (d: Buffer) => this.push(d))
    proc.on('error', (err) => {
      failed = true
      cb(err)
    })
    proc.on('close', (code) => {
      this.proc = undefined
      if (failed) return
      // 11: no Pageant window. Other non-zero codes are helper faults.
      if (code === 11) return cb(new Error('Pageant is not running'))
      if (code) return cb(new Error(`Pageant helper failed (${code})`))
      cb()
    })
    proc.stdin!.end(data)
  }

  _destroy(err: Error | null, cb: (err: Error | null) => void): void {
    this.buffer = null
    this.proc?.kill()
    this.proc = undefined
    cb(err)
  }
}

export class PageantAgent extends OpenSSHAgent {
  constructor(private exe: string) {
    super('pageant')
  }
  getStream(cb: (err: Error | undefined, stream?: Duplex) => void): void {
    cb(undefined, new PageantSocket(this.exe))
  }
}

export interface AgentEnv {
  exists(p: string): boolean
  pagent: string
}

const defaultEnv = (): AgentEnv => ({ exists: (p) => fs.existsSync(p), pagent: pagentPath() })

/**
 * The agent to log in with and to forward. 'auto': the Windows OpenSSH agent when its
 * pipe exists, else Pageant (a login through a Pageant that is not running just moves
 * on to the next method). null when the chosen agent cannot be used on this system.
 */
export function resolveAgent(
  kind: SshAgentKind,
  env: AgentEnv = defaultEnv()
): string | BaseAgent | null {
  if (process.platform !== 'win32') {
    const sock = process.env.SSH_AUTH_SOCK
    return kind === 'pageant' ? null : sock && sock.length > 0 ? sock : null
  }
  const openssh = env.exists(OPENSSH_AGENT_PIPE)
  if (kind === 'openssh') return openssh ? OPENSSH_AGENT_PIPE : null
  if (kind === 'auto' && openssh) return OPENSSH_AGENT_PIPE
  return env.exists(env.pagent) ? new PageantAgent(env.pagent) : null
}

/** Plain-words name for messages. */
export const agentLabel = (a: string | BaseAgent | null): string =>
  a === null ? 'no SSH agent' : a instanceof PageantAgent ? 'Pageant' : 'the OpenSSH agent'
