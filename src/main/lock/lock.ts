/**
 * App lock: while locked the window is covered, input is ignored and the IPC
 * guard (index.ts) refuses everything except unlocking. Sessions keep running.
 * Unlock: the master password when one is set (it is needed to open the vault),
 * otherwise Windows Hello.
 */
import type { Vault } from './vault'
import type { HelloResult } from './hello'
import type { LockState } from '../../shared/ipc'

export type { LockState }

export interface LockDeps {
  vault: Vault
  settings(): { lockEnabled: boolean; lockIdleMinutes: number }
  helloAvailable(): Promise<boolean>
  helloVerify(): Promise<HelloResult>
  /** Tells the window the state changed. */
  changed(s: LockState): void
  now?(): number
}

/** After this many wrong passwords in a row each try waits a little longer. */
const FREE_TRIES = 3
const MAX_DELAY_MS = 30_000

export class LockManager {
  private locked: boolean
  private hello = false
  /** The Windows Hello check has answered. */
  private helloKnown = false
  private helloCheck: Promise<void> | null = null
  private failures = 0
  private blockedUntil = 0

  constructor(private readonly d: LockDeps) {
    this.locked = this.active()
    this.needHello()
  }

  /** Looks Windows Hello up once (it starts PowerShell, so only when it matters). */
  async checkHello(): Promise<LockState> {
    this.helloCheck ??= this.d.helloAvailable().then((v) => {
      this.hello = v
      this.helloKnown = true
      // No way to unlock (no Hello, no master password): never keep the app shut.
      if (this.locked && !this.canUnlock()) this.opened()
      else this.emit()
    })
    await this.helloCheck
    return this.state()
  }

  /** The lock is on and Windows Hello is what would open it. */
  private needHello(): void {
    if (this.d.settings().lockEnabled && !this.d.vault.enabled) void this.checkHello()
  }

  /** A lock is configured: the setting is on, or a master password exists. */
  active(): boolean {
    return this.d.settings().lockEnabled || this.d.vault.enabled
  }

  isLocked(): boolean {
    return this.locked
  }

  state(): LockState {
    const master = this.d.vault.enabled
    return {
      locked: this.locked,
      method: master ? 'password' : this.hello ? 'hello' : 'none',
      masterEnabled: master,
      helloAvailable: this.hello,
      helloKnown: this.helloKnown,
      failures: this.failures
    }
  }

  private emit(): void {
    this.d.changed(this.state())
  }

  /** Hello or the master password can open the lock (unknown Hello counts as yes). */
  private canUnlock(): boolean {
    return this.d.vault.enabled || this.hello || !this.helloKnown
  }

  /** Locks now (does nothing when no lock is configured or nothing could open it). */
  lock(): boolean {
    if (!this.active() || !this.canUnlock()) return false
    this.d.vault.lock()
    this.needHello()
    if (!this.locked) {
      this.locked = true
      this.emit()
    }
    return true
  }

  /** Called every few seconds with the system idle time. */
  idle(seconds: number): void {
    const m = this.d.settings().lockIdleMinutes
    if (m > 0 && seconds >= m * 60) this.lock()
  }

  private opened(): void {
    this.locked = false
    this.failures = 0
    this.emit()
  }

  async unlockHello(): Promise<HelloResult | 'needs-password'> {
    if (!this.locked) return 'verified'
    if (this.d.vault.enabled) return 'needs-password'
    const r = await this.d.helloVerify()
    if (r === 'verified') this.opened()
    return r
  }

  /** The master password; false when wrong or tried too soon after failures. */
  unlockPassword(password: string): boolean {
    const now = this.d.now?.() ?? Date.now()
    if (now < this.blockedUntil) return false
    if (!this.d.vault.enabled || !this.d.vault.unlock(password)) {
      this.failures++
      if (this.failures > FREE_TRIES)
        this.blockedUntil = now + Math.min(MAX_DELAY_MS, 1000 * 2 ** (this.failures - FREE_TRIES))
      this.emit()
      return false
    }
    this.opened()
    return true
  }

  /**
   * The lock was switched off in Settings or the master password removed while
   * unlocked: nothing to do. Switched on: stays open until the next lock.
   */
  settingsChanged(): void {
    this.needHello()
    if (this.locked && !this.active()) this.opened()
    else this.emit()
  }
}

/** IPC channels that work while locked (everything else is refused). */
export const OPEN_WHILE_LOCKED = new Set([
  'lock:state',
  'lock:unlockHello',
  'lock:unlockPassword',
  // What the window needs to draw itself (no hosts, secrets or sessions).
  'settings:get',
  'policy:get',
  'keybindings:get',
  'shells:list',
  'window:minimize',
  'window:maximize',
  'window:close',
  'window:toggleFullscreen',
  'window:getFullscreen',
  // Fire-and-forget: terminal size follows the window; the layout file holds no secrets.
  'session:resize',
  // Only a count: without it a busy terminal would stay paused after unlocking.
  'session:shown',
  'layout:sessionSave'
])
