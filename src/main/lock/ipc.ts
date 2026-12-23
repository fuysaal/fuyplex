import type { BrowserWindow, IpcMain } from 'electron'
import { IPC } from '../../shared/ipc'
import { OPEN_WHILE_LOCKED, type LockManager } from './lock'
import { isMasterPassword, type Vault } from './vault'
import type { HostStore } from '../store/hosts'

/**
 * Every IPC handler registered after this refuses to run while Fuyplex is locked
 * (except OPEN_WHILE_LOCKED). Must run before any other ipcMain.handle / on.
 */
export function guardIpc(
  ipcMain: IpcMain,
  isLocked: () => boolean,
  afterSettingsSave: () => void
): void {
  const handle = ipcMain.handle.bind(ipcMain)
  const on = ipcMain.on.bind(ipcMain)
  ipcMain.handle = (channel, fn) =>
    handle(channel, async (e, ...args) => {
      if (isLocked() && !OPEN_WHILE_LOCKED.has(channel)) throw new Error('LOCKED')
      const r = await fn(e, ...args)
      if (channel === IPC.settingsSave) afterSettingsSave()
      return r
    })
  ipcMain.on = (channel, fn) =>
    on(channel, (e, ...args) => {
      if (isLocked() && !OPEN_WHILE_LOCKED.has(channel)) return
      fn(e, ...args)
    })
}

/** The window handle Windows Hello attaches its prompt to. */
export function windowHandle(win: BrowserWindow | null): bigint {
  if (!win || win.isDestroyed()) return 0n
  const h = win.getNativeWindowHandle()
  return h.length >= 8 ? h.readBigUInt64LE(0) : BigInt(h.readUInt32LE(0))
}

export function registerLockIpc(
  ipcMain: IpcMain,
  d: { lock: LockManager; vault: Vault; hosts: HostStore }
): void {
  const rewrite = (p: Map<string, string>): void => d.hosts.rewriteSecrets(p)
  const plain = (): Map<string, string> => d.hosts.allSecrets()
  ipcMain.handle(IPC.lockState, () => d.lock.state())
  ipcMain.handle(IPC.lockNow, () => d.lock.lock())
  ipcMain.handle(IPC.lockCheckHello, () => d.lock.checkHello())
  ipcMain.handle(IPC.lockUnlockHello, () => d.lock.unlockHello())
  ipcMain.handle(IPC.lockUnlockPassword, (_e, p: unknown) => {
    const pw = (p as { password?: unknown } | null)?.password
    if (typeof pw !== 'string' || pw.length > 1024) throw new Error('INVALID_ARGS')
    return d.lock.unlockPassword(pw)
  })
  ipcMain.handle(IPC.masterSet, (_e, p: unknown) => {
    const o = (p ?? {}) as { current?: unknown; next?: unknown }
    if (!isMasterPassword(o.next)) throw new Error('INVALID_ARGS')
    if (o.current !== undefined && o.current !== null && typeof o.current !== 'string')
      throw new Error('INVALID_ARGS')
    d.vault.setPassword((o.current as string | null | undefined) ?? null, o.next, rewrite, plain)
    d.lock.settingsChanged()
    return d.lock.state()
  })
  ipcMain.handle(IPC.masterRemove, (_e, p: unknown) => {
    const pw = (p as { current?: unknown } | null)?.current
    if (typeof pw !== 'string') throw new Error('INVALID_ARGS')
    d.vault.removePassword(pw, rewrite, plain)
    d.lock.settingsChanged()
    return d.lock.state()
  })
}
