import type { SFTPWrapper } from 'ssh2'
import type * as NodePty from 'node-pty'
import { fingerprint, type KnownHosts } from '../store/knownHosts'
import type { SshPrompts, SshTarget } from './ssh'
import type { Session } from './types'
import {
  AskpassServer,
  askpassVia,
  createSystemSshSession,
  findSshExe,
  keygenFor,
  openSystemSftp,
  probeHostKey,
  systemSshArgs,
  trustForOpenSsh,
  userKnownHosts,
  writeProxyHelper,
  PROXY_HELPER_ENV,
  type ProxyHelper
} from './systemSsh'
import { openProxy } from './proxy'

/**
 * Windows OpenSSH hosts with Fuyplex's dialogs: the password dialog answers ssh's
 * questions, and a server key is checked against Fuyplex's own list before OpenSSH's.
 */
export class SystemSshHosts {
  private readonly askpass: AskpassServer
  private helper: ProxyHelper | null = null

  constructor(
    private readonly askpassDir: string,
    private readonly d: {
      knownHosts: KnownHosts
      prompts: SshPrompts
      pty: () => typeof NodePty
      sshExe?: () => string | null
      /** OpenSSH's known_hosts; tests use their own so a user's file is never touched. */
      knownHostsFile?: string
    }
  ) {
    this.askpass = new AskpassServer(askpassDir)
  }

  /** The proxy helper, only for hosts with a SOCKS or HTTP proxy. */
  private proxyFor(t: SshTarget): ProxyHelper | null {
    if (!t.proxy || t.proxy.type === 'command') return null
    this.helper ??= writeProxyHelper(this.askpassDir)
    return this.helper
  }

  private isolate(): string[] {
    const f = this.d.knownHostsFile
    return f ? ['-F', 'NUL', '-o', `UserKnownHostsFile=${f}`] : []
  }

  private ssh(): string {
    const exe = (this.d.sshExe ?? findSshExe)()
    if (!exe) throw new Error('OPENSSH_MISSING')
    return exe
  }

  /** SFTP over a second ssh.exe; rejects with ssh's own reason. */
  async openSftp(t: SshTarget): Promise<SFTPWrapper> {
    const ssh = this.ssh()
    const helper = this.proxyFor(t)
    const args = [...this.isolate(), ...systemSshArgs(t, 'sftp', undefined, helper)]
    const { knownHosts, prompts } = this.d
    await trustForOpenSsh(t, {
      keygen: keygenFor(ssh),
      file: this.d.knownHostsFile ?? userKnownHosts(),
      // Through the host's proxy, like the connection itself.
      probe: async (host, port) =>
        t.proxy
          ? probeHostKey(host, port, 10000, await openProxy(t.proxy, host, port))
          : probeHostKey(host, port),
      decide: async (key) => {
        const fp = fingerprint(key)
        const state = knownHosts.check(t.host, t.port, fp)
        if (state === 'match') return true
        if (state === 'changed') return false
        const ok = await prompts.verifyHostKey({
          host: t.host,
          port: t.port,
          fingerprint: fp,
          kind: 'new',
          previous: null
        })
        if (ok) knownHosts.trust(t.host, t.port, fp)
        return ok
      }
    })
    // Cancelling a question stops ssh.exe: it would otherwise wait on its own.
    const stop = new AbortController()
    const reg = this.askpass.register(
      askpassVia(
        t,
        {
          secret: async (p) => {
            const v = await prompts.askSecret(p)
            if (v === null) stop.abort()
            return v
          }
        },
        t.secretFrom
      )
    )
    const env = helper ? { ...reg.env, ...PROXY_HELPER_ENV } : reg.env
    return openSystemSftp(ssh, args, env, reg.release, undefined, stop.signal)
  }

  /** A terminal running ssh.exe; its SFTP panel opens a second ssh.exe. */
  terminal(t: SshTarget, o: { cols: number; rows: number; startIn?: string }): Session {
    const ssh = this.ssh()
    const helper = this.proxyFor(t)
    // A password manager answers the login through askpass; otherwise ssh.exe asks in
    // the terminal itself, as it always did.
    const reg = t.secretFrom
      ? this.askpass.register(
          askpassVia(t, { secret: (p) => this.d.prompts.askSecret(p) }, t.secretFrom)
        )
      : null
    const env = { ...(helper ? PROXY_HELPER_ENV : {}), ...(reg?.env ?? {}) }
    const session = createSystemSshSession({
      ssh,
      args: [...this.isolate(), ...systemSshArgs(t, 'terminal', o.startIn, helper)],
      env: Object.keys(env).length ? env : undefined,
      cols: o.cols,
      rows: o.rows,
      x11Display: typeof t.x11 === 'string' ? t.x11 : null,
      pty: this.d.pty(),
      openSftp: () => this.openSftp({ ...t, forwards: [] })
    })
    if (reg) session.onExit(() => reg.release())
    return session
  }

  close(): void {
    this.askpass.close()
  }
}
