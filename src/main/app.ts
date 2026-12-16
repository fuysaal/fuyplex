import { PasswordManagers } from './pwmanager'
import { findTool, runTool } from './pwmanager/tools'
import { IPC } from '../shared/ipc'
import path from 'node:path'
import { app, BrowserWindow, Menu, dialog, globalShortcut, ipcMain, powerMonitor } from 'electron'
import { createMainWindow } from './window'
import { loadSettings } from './store/settings'
import { cleanupStagedUpdates, registerUpdateIpc } from './update'
import { registerAiIpc } from './ai'
import { registerLicenseIpc } from './license'
import { closeListeners, pruneSessionLogs, rdpDeps, registerIpc } from './ipc'
import { applyGlobalHotkey } from './globalHotkey'
import { cleanupRdpCredentials } from './sessions/rdp'
import { bindSessionLifecycle } from './sessions/lifecycle'
import { HostStore, createSafeStorageCipher } from './store/hosts'
import { SessionManager } from './sessions/manager'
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
import { Vault } from './lock/vault'
import { LockManager } from './lock/lock'
import { helloAvailable, helloVerify } from './lock/hello'
import { guardIpc, registerLockIpc, windowHandle } from './lock/ipc'

let mainWindow: BrowserWindow | null = null

const send = (ch: string, payload: unknown): void => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(ch, payload)
}
const manager = new SessionManager(send)
const prompts = new PromptBroker(send)
const sftp = new SftpManager(send, (file) =>
  openInEditor(file, loadSettings(app.getPath('userData')).externalEditor)
)
// Pending prompts are cancelled whenever sessions are torn down.
const teardown = {
  closeAll: (): void => {
    prompts.cancelAll()
    manager.closeAll()
    sftp.closeAll()
  }
}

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
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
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

  app.whenReady().then(() => {
    // Saved passwords: DPAPI, plus the master password's key when one is set.
    const vault = new Vault(
      createSafeStorageCipher(),
      path.join(app.getPath('userData'), 'master.json')
    )
    const hosts = new HostStore(path.join(app.getPath('userData'), 'hosts.json'), vault)
    // 1Password / Bitwarden / KeePassXC: unlocks are kept in memory only.
    const managers = new PasswordManagers({
      exists: fs.existsSync,
      find: findTool,
      run: runTool,
      ask: (p) => prompts.askSecret(p),
      now: () => Date.now()
    })
    app.on('before-quit', () => managers.forget())
    const lock = new LockManager({
      vault,
      settings: () => loadSettings(app.getPath('userData')),
      helloAvailable,
      helloVerify: () => helloVerify(windowHandle(mainWindow), 'Unlock Fuyplex'),
      changed: (s) => {
        // Unlocked password managers are forgotten with the lock.
        if (s.locked) managers.forget()
        send(IPC.lockChanged, s)
      }
    })
    // Before any other handler: while locked only unlocking and window controls answer.
    guardIpc(
      ipcMain,
      () => lock.isLocked(),
      () => lock.settingsChanged()
    )
    registerLockIpc(ipcMain, { lock, vault, hosts })
    // Lock when Windows locks or sleeps, and after the idle time (checked every 15 s).
    powerMonitor.on('lock-screen', () => lock.lock())
    powerMonitor.on('suspend', () => lock.lock())
    setInterval(() => lock.idle(powerMonitor.getSystemIdleTime()), 15_000).unref()
    const knownHosts = new KnownHosts(path.join(app.getPath('userData'), 'known_hosts'))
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
    registerIpc({ manager, hosts, knownHosts, prompts, sftp, snippets, managers })
    registerUpdateIpc()
    const onboarding = new Onboarding(app.getPath('userData'))
    ipcMain.handle(IPC.onboardingGet, () => onboarding.shouldWelcome())
    ipcMain.handle(IPC.onboardingDone, () => onboarding.done(app.getVersion()))
    registerLicenseIpc()
    registerAiIpc(ipcMain, () => loadSettings(app.getPath('userData')))
    // The installer copy from the last update has run by now.
    cleanupStagedUpdates()
    // Local copies of remote files left by a crash.
    fs.rmSync(editRoot(), { recursive: true, force: true })
    // Old session logs go by the chosen retention: now and every hour.
    pruneSessionLogs()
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
    mainWindow = createMainWindow(loadSettings(app.getPath('userData')).theme)
    applyGlobalHotkey(loadSettings(app.getPath('userData')), () => mainWindow)
    mainWindow.on('enter-full-screen', () => send(IPC.windowFullscreenChanged, true))
    mainWindow.on('leave-full-screen', () => send(IPC.windowFullscreenChanged, false))
    bindSessionLifecycle(mainWindow.webContents, teardown)
    // Closing the window ends every terminal and connection: ask first (Settings > General).
    mainWindow.on('close', (e) => {
      const win = mainWindow
      if (!win || testHooksAllowed() || manager.count === 0) return
      if (!loadSettings(app.getPath('userData')).confirmClose) return
      const n = manager.count
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question',
        buttons: ['Close', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'Close Fuyplex?',
        message: `Close Fuyplex and end ${n} open ${n === 1 ? 'session' : 'sessions'}?`,
        detail:
          'Running programs and SSH connections stop. Turn this question off in Settings > General.'
      })
      if (choice !== 0) e.preventDefault()
    })
    mainWindow.on('closed', () => {
      mainWindow = null
    })
  })

  // Credentials Fuyplex added for Remote Desktop are removed before the process exits.
  let rdpCleaned = false
  app.on('before-quit', (e) => {
    teardown.closeAll()
    if (process.platform !== 'win32' || rdpCleaned) return
    const deps = rdpDeps()
    if (deps.ledger.list().length === 0) return
    e.preventDefault()
    rdpCleaned = true
    void cleanupRdpCredentials(deps).finally(() => app.quit())
  })
  app.on('window-all-closed', () => app.quit())
}
