import path from 'node:path'
import fs from 'node:fs'
import type { HostStore } from '../store/hosts'
import type { KnownHosts } from '../store/knownHosts'
import type { LockManager } from '../lock/lock'
import { loadSettings } from '../store/settings'
import { policy } from '../policy'
import { savedSshTarget } from '../ipc'
import { ProjectStore } from '../store/projects'
import { CliService } from './service'
import { CliMailbox, CLI_FOLDER, appendCliAudit } from './mailbox'
import { runSshCli } from './sshExec'

/** Runs inside the already-open app, never a second vault or a second GUI instance. */
export class LocalCli {
  private readonly service: CliService
  private readonly mailbox: CliMailbox
  private timer?: ReturnType<typeof setInterval>
  constructor(
    private readonly profile: string,
    hosts: HostStore,
    knownHosts: KnownHosts,
    private readonly lock: LockManager
  ) {
    const dir = path.join(profile, CLI_FOLDER)
    this.service = new CliService({
      settings: () => loadSettings(profile),
      locked: () =>
        lock.isLocked() || (policy().requireLock === true && lock.state().method === 'none'),
      policy,
      hosts: () => hosts.list(),
      // Use a fresh snapshot: project changes are saved by the main app.
      scope: () => new ProjectStore(profile).active()?.scope ?? null,
      audit: (entry) => appendCliAudit(dir, entry),
      execute: (host, command, options, signal, permitted) => {
        const target = savedSshTarget(hosts, host.id)
        return runSshCli(
          target,
          { knownHosts, readFile: (f) => fs.readFileSync(f) },
          command,
          options,
          signal,
          permitted
        )
      }
    })
    this.mailbox = new CliMailbox(dir, (req, signal) => this.service.run(req, signal))
  }
  refresh(): void {
    const s = loadSettings(this.profile)
    if (
      !s.cliEnabled ||
      this.lock.isLocked() ||
      (policy().requireLock && this.lock.state().method === 'none') ||
      policy().disableCli ||
      policy().requireSecurityCheck ||
      policy().requireSessionLogging
    ) {
      this.stop()
      return
    }
    try {
      this.mailbox.start()
      if (!this.timer && this.mailbox.active()) {
        this.timer = setInterval(() => this.refresh(), 2000)
        this.timer.unref()
      }
    } catch {
      this.stop() /* fail closed when ACL unavailable */
    }
  }
  stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
    this.service.cancelAll()
    this.mailbox.stop()
  }
}
