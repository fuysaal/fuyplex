import { PasswordManagers } from './pwmanager'
import { findTool, runTool } from './pwmanager/tools'
import { IPC } from '../shared/ipc'
import path from 'node:path'
import {
  app,
  BrowserWindow,
  Menu,
  dialog,
  globalShortcut,
  ipcMain,
  powerMonitor,
  screen
} from 'electron'
import { createMainWindow } from './window'
import { loadSettings } from './store/settings'
import { preloadPolicy } from './policy'
import { cleanupStagedUpdates, registerUpdateIpc } from './update'
import { registerAiIpc } from './ai'
import { closeListeners, pruneSessionLogs, rdpDeps, registerIpc } from './ipc'
import { applyGlobalHotkey } from './globalHotkey'
import { cleanupRdpCredentials } from './sessions/rdp'
import { bindSessionLifecycle } from './sessions/lifecycle'
import { HostStore, createSafeStorageCipher } from './store/hosts'
import { SessionManager } from './sessions/manager'
import { running } from './sessions/pty'
import { KnownHosts } from './store/knownHosts'
import { PromptBroker } from './prompts'
import { SftpManager } from './sftp/ipc'
import { SnippetStore } from './store/snippets'
import { openInEditor } from './openInEditor'
import { editRoot } from './sftp/remoteEdit'
import fs from 'node:fs'
import os from 'node:os'
import { ErrorLog, registerErrorLog } from './errorLog'
import { Onboarding } from './onboarding'
import { DEBUG_SWITCHES, testHooksAllowed } from './testHooks'
import { removeOldAdminProfiles } from './adminProfiles'
import { Vault } from './lock/vault'
import { LockManager } from './lock/lock'
import { helloAvailable, helloVerify } from './lock/hello'
import { cascade, Windows } from './windows'
import { dropBounds, onStrip, TabMoves } from './tabMoves'
import { guardIpc, registerLockIpc, windowHandle } from './lock/ipc'
import { LocalCli } from './cli/localCli'

const windows = new Windows()
const send = (ch: string, payload: unknown, owner?: number): void =>
  windows.send(ch, payload, owner)
const owner = (): number | undefined => windows.current()
const manager = new SessionManager(send, owner, (of) => windows.hurry(of))
const prompts = new PromptBroker(send, () => windows.asked())
const sftp = new SftpManager(
  send,
  (file) => openInEditor(file, loadSettings(app.getPath('userData')).externalEditor),
  owner
)
/** Ends the sessions of one window, or all; their pending prompts are cancelled too. */
function teardown(of?: number): void {
  prompts.cancelAll(of)
  manager.closeAll(of)
  sftp.closeAll(of)
}
let quitting = false

// An installed Fuyplex never runs with a debugging port: another program could start it
// that way and read the terminals (and passwords typed into them) over the DevTools protocol.
if (app.isPackaged && DEBUG_SWITCHES.some((s) => app.commandLine.hasSwitch(s))) {
  console.error('Fuyplex refuses to start with a debugging switch')
  app.exit(1)
}

// No proxy auto-detection (WPAD lookups): Fuyplex's only HTTP request of its own is the
// update check, sent when the user presses Check for updates.
app.commandLine.appendSwitch('no-proxy-server')

// Linux E2E (scripts/e2e-linux.sh): Playwright forces Chromium's --password-store=basic,
// which Fuyplex refuses for passwords; use the test session's GNOME keyring instead.
if (testHooksAllowed() && process.env.FUYPLEX_E2E_KEYRING && process.platform === 'linux')
  app.commandLine.appendSwitch('password-store', 'gnome-libsecret')

if (process.env.FUYPLEX_USER_DATA) app.setPath('userData', process.env.FUYPLEX_USER_DATA)

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // Starting Fuyplex again opens another window (null until the first one is up).
  let openWindow: (() => void) | null = null
  app.on('second-instance', () => {
    if (!quitting) openWindow?.()
  })

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    closeListeners()
  })

  // Local error report (Settings > General / About); errors before the window opens count too.
  const errorLog = new ErrorLog(
    path.join(app.getPath('userData'), 'errors'),
    () => loadSettings(app.getPath('userData')).errorReports
  )
  registerErrorLog(errorLog, {
    ipcMain,
    app,
    dialog,
    BrowserWindow,
    channels: {
      report: IPC.errorReport,
      get: IPC.errorsGet,
      save: IPC.errorsSave,
      clear: IPC.errorsClear
    },
    about: () => ({
      version: app.getVersion(),
      os: `${process.platform === 'win32' ? 'Windows' : process.platform} ${os.release()} ${process.arch}`,
      electron: process.versions.electron
    }),
    enabled: () => loadSettings(app.getPath('userData')).errorReports
  })

  app.whenReady().then(async () => {
    // Started in index.ts; nothing below may read a setting before the policy is known.
    await preloadPolicy()
    // Saved passwords: DPAPI, plus the master password's key when one is set.
    const vault = new Vault(
      createSafeStorageCipher(),
      path.join(app.getPath('userData'), 'master.json')
    )
    const hosts = new HostStore(path.join(app.getPath('userData'), 'hosts.json'), vault)
    errorLog.servers = () => hosts.list().map((h) => h.host)
    // 1Password / Bitwarden / KeePassXC: unlocks are kept in memory only.
    const managers = new PasswordManagers({
      exists: fs.existsSync,
      find: findTool,
      run: runTool,
      ask: (p) => prompts.askSecret(p),
      now: () => Date.now()
    })
    app.on('before-quit', () => managers.forget())
    // The lock, first window and hotkey are created in the same synchronous turn.
    // Later calls must see edits made by the user or another window.
    const settingsDir = app.getPath('userData')
    let startup: ReturnType<typeof loadSettings> | undefined = loadSettings(settingsDir)
    const settings = (): ReturnType<typeof loadSettings> => startup ?? loadSettings(settingsDir)
    const cliRef: { current?: LocalCli } = {}
    const lock = new LockManager({
      vault,
      settings,
      helloAvailable,
      helloVerify: () => helloVerify(windowHandle(windows.last()), 'Unlock Fuyplex'),
      changed: (s) => {
        // Unlocked password managers are forgotten with the lock.
        if (s.locked) managers.forget()
        cliRef.current?.refresh()
        send(IPC.lockChanged, s)
      }
    })
    windows.bindIpc(ipcMain)
    // Before any other handler: while locked only unlocking and window controls answer.
    guardIpc(
      ipcMain,
      () => lock.isLocked(),
      () => {
        lock.settingsChanged()
        cliRef.current?.refresh()
      }
    )
    registerLockIpc(ipcMain, { lock, vault, hosts })
    // Lock when Windows locks or sleeps, and after the idle time (checked every 15 s).
    powerMonitor.on('lock-screen', () => lock.lock())
    powerMonitor.on('suspend', () => lock.lock())
    setInterval(() => lock.idle(powerMonitor.getSystemIdleTime()), 15_000).unref()
    const knownHosts = new KnownHosts(path.join(app.getPath('userData'), 'known_hosts'))
    cliRef.current = new LocalCli(settingsDir, hosts, knownHosts, lock)
    app.on('before-quit', () => cliRef.current?.stop())
    // No default menu: its accelerators (Ctrl+R/W/M, devtools) would bypass Fuyplex's keymap.
    // macOS needs one for ⌘Q, ⌘H and ⌘C/⌘V/⌘A in text fields; the terminal's own shortcuts
    // call preventDefault, so the menu never handles a key twice. No ⌘W / ⌘R items.
    Menu.setApplicationMenu(
      process.platform === 'darwin'
        ? Menu.buildFromTemplate([
            { role: 'appMenu' },
            { role: 'editMenu' },
            {
              label: 'Window',
              submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'front' }]
            }
          ])
        : null
    )
    const snippets = new SnippetStore(path.join(app.getPath('userData'), 'snippets.json'))
    const keepers = registerIpc({
      manager,
      hosts,
      knownHosts,
      prompts,
      sftp,
      snippets,
      managers,
      windows,
      vault
    })
    registerUpdateIpc()
    const onboarding = new Onboarding(app.getPath('userData'))
    ipcMain.handle(IPC.onboardingGet, () => onboarding.shouldWelcome())
    ipcMain.handle(IPC.onboardingDone, () => onboarding.done(app.getVersion()))
    registerAiIpc(ipcMain, settings)
    const newWindow = (over: BrowserWindow | null, at?: Electron.Point | null): number => {
      const from = over?.getNormalBounds()
      const win = createMainWindow(
        settings().theme,
        from &&
          (at
            ? dropBounds(from, at, screen.getDisplayNearestPoint(at).workArea)
            : cascade(from, screen.getDisplayMatching(from).workArea)),
        at !== undefined
      )
      const id = windows.add(win)
      win.on('enter-full-screen', () => send(IPC.windowFullscreenChanged, true, id))
      win.on('leave-full-screen', () => send(IPC.windowFullscreenChanged, false, id))
      bindSessionLifecycle(win.webContents, { closeAll: () => teardown(id) })
      win.on('close', (e) => confirmClose(win, id, e))
      let wasPrimary = false
      win.on('close', () => {
        wasPrimary = windows.primary() === id
      })
      win.on('closed', () => {
        teardown(id)
        tabMoves.closed(id)
        for (const k of keepers) k.closed(id, wasPrimary, quitting)
      })
      return id
    }
    openWindow = () => void newWindow(windows.last())
    const tabMoves = new TabMoves({
      manager,
      windowAt: (at, except) =>
        windows.find(
          (w) => w.isVisible() && !w.isMinimized() && onStrip(w.getBounds(), at),
          except
        ),
      open: (from, at) =>
        newWindow(windows.get(from), at && { x: Math.round(at.x), y: Math.round(at.y) }),
      deliver: (to, tab) => {
        windows.send(IPC.tabArrived, tab, to)
        windows.get(to)?.focus()
      }
    })
    tabMoves.register(ipcMain)
    // Closing a window ends its terminals and connections: ask first (Settings > General).
    const confirmClose = (win: BrowserWindow, id: number, e: Electron.Event): void => {
      const n = manager.countOf(id)
      if (testHooksAllowed() || n === 0) return
      if (!settings().confirmClose) return
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question',
        buttons: ['Close', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: windows.count > 1 ? 'Close this window?' : 'Close Fuyplex?',
        message: `Close ${windows.count > 1 ? 'this window' : 'Fuyplex'} and end ${n} open ${n === 1 ? 'session' : 'sessions'}?`,
        detail:
          'Running programs and SSH connections stop. Turn this question off in Settings > General.'
      })
      if (choice !== 0) {
        e.preventDefault()
        quitting = false
      }
    }
    openWindow()
    cliRef.current.refresh()
    // Housekeeping comes after the first window so it does not delay it. Still in the same
    // turn: no request from the window is answered before the leftovers are gone.
    // The installer copy from the last update has run by now.
    cleanupStagedUpdates()
    // Local copies of remote files left by a crash.
    fs.rmSync(editRoot(), { recursive: true, force: true })
    // Scripts that versions up to 0.9.6 wrote for ssh.exe; they ship with the app now.
    fs.rmSync(path.join(app.getPath('userData'), 'askpass'), { recursive: true, force: true })
    if (process.platform === 'win32') void removeOldAdminProfiles(os.tmpdir())
    // Old session logs go by the chosen retention: now and every hour.
    pruneSessionLogs(startup)
    setInterval(pruneSessionLogs, 60 * 60 * 1000).unref()
    // Credentials left by a crash or a quit while Remote Desktop was open.
    if (process.platform === 'win32') void cleanupRdpCredentials(rdpDeps())
    // Linux / macOS: hosts, logs and known_hosts are readable by this user only.
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(app.getPath('userData'), 0o700)
      } catch {
        /* folder on a file system without modes */
      }
    }
    applyGlobalHotkey(startup, () => windows.last())
    startup = undefined
  })

  // Credentials Fuyplex added for Remote Desktop are removed before the process exits.
  let rdpCleaned = false
  app.on('before-quit', (e) => {
    quitting = true
    teardown()
    if (process.platform !== 'win32' || rdpCleaned) return
    const deps = rdpDeps()
    if (deps.ledger.list().length === 0) return
    e.preventDefault()
    rdpCleaned = true
    void cleanupRdpCredentials(deps).finally(() => app.quit())
  })
  // The windows are closed and the terminals told to end; leave once they have (see `running`).
  let waited = false
  app.on('will-quit', (e) => {
    if (waited || running.count === 0) return
    e.preventDefault()
    waited = true
    void running.ended(3000).then(() => app.quit())
  })
  app.on('window-all-closed', () => app.quit())
}
