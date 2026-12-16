import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { IPC, extractErrorCode, type FuyplexApi } from '../shared/ipc'
import type { AuthRequest, HostKeyRequest } from '../shared/types'
import type { ListenerConnection } from '../shared/ipc'

// Electron prefixes remote errors; surface just the UPPER_SNAKE code.
async function invoke<T>(channel: string, payload?: unknown): Promise<T> {
  try {
    return (await ipcRenderer.invoke(channel, payload)) as T
  } catch (err) {
    const code = err instanceof Error ? extractErrorCode(err.message) : null
    throw code ? new Error(code) : err
  }
}

/** Third part of "10.0.22631"; sandboxed preloads still expose getSystemVersion. */
function windowsBuild(): number | null {
  if (process.platform !== 'win32') return null
  const n = Number(process.getSystemVersion().split('.')[2])
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Subscribes to a main-process event; returns the unsubscribe function. */
function listen<T>(channel: string, cb: (p: T) => void): () => void {
  const l = (_e: IpcRendererEvent, p: T): void => cb(p)
  ipcRenderer.on(channel, l)
  return () => {
    ipcRenderer.removeListener(channel, l)
  }
}

const api: FuyplexApi = {
  isE2E: process.argv.includes('--fuyplex-e2e'),
  windowsBuild: windowsBuild(),
  platform: process.platform,
  lockState: () => invoke(IPC.lockState),
  lockNow: () => invoke(IPC.lockNow),
  unlockHello: () => invoke(IPC.lockUnlockHello),
  unlockPassword: (password) => invoke(IPC.lockUnlockPassword, { password }),
  setMasterPassword: (current, next) => invoke(IPC.masterSet, { current, next }),
  removeMasterPassword: (current) => invoke(IPC.masterRemove, { current }),
  onLockChanged: (cb) => listen(IPC.lockChanged, cb),
  getPolicy: () => invoke(IPC.policyGet),
  createLocal: (cols, rows, shell, startIn, admin) =>
    invoke(IPC.createLocal, { cols, rows, shell, startIn, admin }),
  sessionCwd: (id) => invoke(IPC.sessionCwd, { id }),
  createSsh: (spec, cols, rows, startIn) =>
    invoke(
      IPC.createSsh,
      'hostId' in spec
        ? { hostId: spec.hostId, cols, rows, startIn }
        : { target: spec.target, cols, rows, startIn }
    ),
  answerHostKey: (requestId, accept) => invoke(IPC.promptHostKeyAnswer, { requestId, accept }),
  answerAuth: (requestId, value) => invoke(IPC.promptAuthAnswer, { requestId, value }),
  pickKeyFile: () => invoke(IPC.pickKeyFile),
  pickVaultFile: (what) => invoke(IPC.pickVaultFile, what),
  listHosts: () => invoke(IPC.hostsList),
  saveHost: (h) => invoke(IPC.hostsSave, h),
  removeHost: (id) => invoke(IPC.hostsRemove, { id }),
  moveHost: (id, group) => invoke(IPC.hostsMove, { id, group }),
  listGroups: () => invoke(IPC.groupsList),
  addGroup: (name) => invoke(IPC.groupsAdd, { name }),
  renameGroup: (from, to) => invoke(IPC.groupsRename, { from, to }),
  removeGroup: (name) => invoke(IPC.groupsRemove, { name }),
  sftpOpen: (from) =>
    invoke(
      IPC.sftpOpen,
      'hostId' in from ? { hostId: from.hostId } : { sessionId: from.sessionId }
    ),
  sftpClose: (id) => ipcRenderer.send(IPC.sftpClose, { id }),
  sftpEdit: (id, path) => invoke(IPC.sftpEdit, { id, path }),
  sftpEditForce: (id) => ipcRenderer.send(IPC.sftpEditForce, { id }),
  sftpEditStop: (id) => ipcRenderer.send(IPC.sftpEditStop, { id }),
  sftpEdits: () => invoke(IPC.sftpEdits),
  onEditStatus: (cb) => listen(IPC.editStatus, cb),
  onSftpStatus: (cb) => listen(IPC.sftpStatus, cb),
  sftpHome: (id) => invoke(IPC.sftpHome, { id }),
  sftpList: (id, path) => invoke(IPC.sftpList, { id, path }),
  sftpMkdir: (id, dir, name) => invoke(IPC.sftpMkdir, { id, dir, name }),
  sftpRename: (id, path, name) => invoke(IPC.sftpRename, { id, path, name }),
  sftpRemove: (id, paths) => invoke(IPC.sftpRemove, { id, paths }),
  localHome: () => invoke(IPC.localHome),
  localList: (path) => invoke(IPC.localList, { path }),
  localMkdir: (dir, name) => invoke(IPC.localMkdir, { dir, name }),
  localRename: (path, name) => invoke(IPC.localRename, { path, name }),
  localTrash: (paths) => invoke(IPC.localTrash, { paths }),
  pathForFile: (file) => webUtils.getPathForFile(file),
  startTransfer: (t) => invoke(IPC.transferStart, t),
  cancelTransfer: (id) => ipcRenderer.send(IPC.transferCancel, { id }),
  retryTransfer: (id, overwrite) => ipcRenderer.send(IPC.transferRetry, { id, overwrite }),
  clearTransfers: (owner) => ipcRenderer.send(IPC.transferClear, { owner }),
  listTransfers: () => invoke(IPC.transferList),
  onTransfer: (cb) => listen(IPC.transferUpdate, cb),
  rdpOpen: (hostId) => invoke(IPC.rdpOpen, { hostId }),
  notify: (title, body) => ipcRenderer.send(IPC.notify, { title, body }),
  saveOutput: (name, text) => invoke(IPC.saveOutput, { name, text }),
  listSnippets: () => invoke(IPC.snippetsList),
  saveSnippet: (s) => invoke(IPC.snippetsSave, s),
  removeSnippet: (id) => invoke(IPC.snippetsRemove, { id }),
  getSettings: () => invoke(IPC.settingsGet),
  saveSettings: (s) => invoke(IPC.settingsSave, s),
  listLogs: () => invoke(IPC.logsList),
  readLog: (name) => invoke(IPC.logsRead, { name }),
  trashLogs: (names) => invoke(IPC.logsTrash, { names }),
  openLogFolder: () => ipcRenderer.send(IPC.logsOpenFolder),
  verifyLog: (name) => invoke(IPC.logsVerify, { name }),
  readCast: (name) => invoke(IPC.logsReadCast, { name }),
  loadSession: () => invoke(IPC.sessionLoad),
  saveSession: (s) => ipcRenderer.send(IPC.sessionSave, s),
  listWorkspaces: () => invoke(IPC.workspacesList),
  saveWorkspace: (w) => invoke(IPC.workspacesSave, w),
  removeWorkspace: (id) => invoke(IPC.workspacesRemove, { id }),
  detectEditors: () => invoke(IPC.editorsDetect),
  pickEditor: () => invoke(IPC.pickEditor),
  listKeys: () => invoke(IPC.keysList),
  globalHotkeyStatus: () => invoke(IPC.globalHotkeyStatus),
  serialPorts: () => invoke(IPC.serialPorts),
  containersList: (context, only) => invoke(IPC.containersList, { context, only }),
  createContainer: (target, cols, rows) => invoke(IPC.createContainer, { target, cols, rows }),
  pwmStatus: () => invoke(IPC.pwmStatus),
  pwmTest: (ref) => invoke(IPC.pwmTest, ref),
  pwmItems: (source) => invoke(IPC.pwmItems, source),
  pwmForget: () => invoke(IPC.pwmForget),
  generateKey: (k) => invoke(IPC.keysGenerate, k),
  installKey: (hostId, name) => invoke(IPC.keysInstall, { hostId, name }),
  exportBackup: (r) => invoke(IPC.backupExport, r),
  readImport: (source, cloud) => invoke(IPC.backupRead, { source, cloud }),
  applyImport: (r) => invoke(IPC.backupApply, r),
  syncInfo: () => invoke(IPC.syncInfo),
  chooseSyncFolder: () => invoke(IPC.syncChoose),
  forgetSyncFolder: () => invoke(IPC.syncForget),
  listProjects: () => invoke(IPC.projectsList),
  saveProject: (p) => invoke(IPC.projectsSave, p),
  removeProject: (id) => invoke(IPC.projectsRemove, { id }),
  activateProject: (id) => invoke(IPC.projectsActivate, { id }),
  listEvidence: (id) => invoke(IPC.evidenceList, { id }),
  addEvidence: (e) => invoke(IPC.evidenceAdd, e),
  noteEvidence: (id, evidenceId, note, severity) =>
    invoke(IPC.evidenceNote, { id, evidenceId, note, severity }),
  captureScreenshot: (rect) => invoke(IPC.captureScreenshot, rect),
  removeEvidence: (id, evidenceId) => invoke(IPC.evidenceRemove, { id, evidenceId }),
  exportReport: (projectId, format, redact) =>
    invoke(IPC.projectReport, { id: projectId, format, redact }),
  startListener: (port, bind, ask) => invoke(IPC.listenerStart, { port, bind, ask }),
  rejectListener: (connId) => invoke(IPC.listenerReject, { connId }),
  stopListener: (port) => invoke(IPC.listenerStop, { port }),
  listListeners: () => invoke(IPC.listenerList),
  attachListener: (connId, cols, rows) => invoke(IPC.listenerAttach, { connId, cols, rows }),
  upgradeShell: (sessionId, cols, rows) => invoke(IPC.listenerUpgrade, { sessionId, cols, rows }),
  onListenerConnection: (cb) => {
    const l = (_e: IpcRendererEvent, c: ListenerConnection): void => cb(c)
    ipcRenderer.on(IPC.listenerConnection, l)
    return () => {
      ipcRenderer.removeListener(IPC.listenerConnection, l)
    }
  },
  listShells: () => invoke(IPC.shellsList),
  openKeybindingsFile: () => invoke(IPC.keybindingsOpen),
  getKeybindings: () => invoke(IPC.keybindingsGet),
  saveKeybindings: (diff) => invoke(IPC.keybindingsSave, diff),
  windowMinimize: () => ipcRenderer.send(IPC.windowMinimize),
  windowToggleMaximize: () => ipcRenderer.send(IPC.windowMaximize),
  windowClose: () => ipcRenderer.send(IPC.windowClose),
  windowToggleFullscreen: () => ipcRenderer.send(IPC.windowToggleFullscreen),
  isFullscreen: () => invoke(IPC.windowGetFullscreen),
  openExternal: (url) => ipcRenderer.send(IPC.openExternal, url),
  getVersion: () => invoke(IPC.appVersion),
  licenseGet: () => invoke(IPC.licenseGet),
  sessionLatency: (id) => invoke(IPC.sessionLatency, { id }),
  tunnelsList: () => invoke(IPC.tunnelsList),
  tunnelsClose: (id) => invoke(IPC.tunnelsClose, { id }),
  aiModels: () => invoke(IPC.aiModels),
  aiAsk: (r) => invoke(IPC.aiAsk, r),
  updateScan: () => invoke(IPC.updateScan),
  updatePick: () => invoke(IPC.updatePick),
  updateInstall: (token, allowOlder) =>
    invoke(IPC.updateInstall, { token, allowOlder: allowOlder === true }),
  updateInfo: () => invoke(IPC.updateInfo),
  updateCheck: () => invoke(IPC.updateCheck),
  updateOpenPage: () => invoke(IPC.updateOpenPage),
  reportError: (e) => ipcRenderer.send(IPC.errorReport, e),
  errorsGet: () => invoke(IPC.errorsGet),
  errorsSave: () => invoke(IPC.errorsSave),
  errorsClear: () => invoke(IPC.errorsClear),
  shouldWelcome: () => invoke(IPC.onboardingGet),
  welcomeDone: () => invoke(IPC.onboardingDone),
  write: (id, data) => ipcRenderer.send(IPC.write, { id, data }),
  resize: (id, cols, rows) => ipcRenderer.send(IPC.resize, { id, cols, rows }),
  close: (id) => ipcRenderer.send(IPC.close, { id }),
  onData: (cb) => {
    const l = (_e: IpcRendererEvent, p: { id: string; data: string }): void => cb(p.id, p.data)
    ipcRenderer.on(IPC.data, l)
    return () => {
      ipcRenderer.removeListener(IPC.data, l)
    }
  },
  onExit: (cb) => {
    const l = (_e: IpcRendererEvent, p: { id: string; code: number | null }): void =>
      cb(p.id, p.code)
    ipcRenderer.on(IPC.exit, l)
    return () => {
      ipcRenderer.removeListener(IPC.exit, l)
    }
  },
  onFullscreenChanged: (cb) => {
    const l = (_e: IpcRendererEvent, fullscreen: boolean): void => cb(fullscreen)
    ipcRenderer.on(IPC.windowFullscreenChanged, l)
    return () => {
      ipcRenderer.removeListener(IPC.windowFullscreenChanged, l)
    }
  },
  onHostKeyPrompt: (cb) => {
    const l = (_e: IpcRendererEvent, p: HostKeyRequest): void => cb(p)
    ipcRenderer.on(IPC.promptHostKey, l)
    return () => {
      ipcRenderer.removeListener(IPC.promptHostKey, l)
    }
  },
  onPromptCancelled: (cb) => {
    const l = (_e: IpcRendererEvent, p: { requestId: string }): void => cb(p.requestId)
    ipcRenderer.on(IPC.promptCancelled, l)
    return () => {
      ipcRenderer.removeListener(IPC.promptCancelled, l)
    }
  },
  onAuthPrompt: (cb) => {
    const l = (_e: IpcRendererEvent, p: AuthRequest): void => cb(p)
    ipcRenderer.on(IPC.promptAuth, l)
    return () => {
      ipcRenderer.removeListener(IPC.promptAuth, l)
    }
  }
}

contextBridge.exposeInMainWorld('fuyplex', api)
