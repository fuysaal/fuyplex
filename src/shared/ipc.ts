import type { ContainerLists, ContainerTarget } from './containers'
import type { VaultRef, VaultTestResult, VaultToolStatus } from './vault'
import type { VaultItemsResult, VaultListSource } from './vaultItems'
import type { Action } from './actions'
import type { Evidence, Project, ProjectInput } from './project'
import type {
  ExportRequest,
  ImportPreview,
  ImportRequest,
  ImportResult,
  ImportSource,
  CloudRequest,
  SyncInfo
} from './backup'
import type {
  AuthRequest,
  Host,
  HostInput,
  HostKeyRequest,
  Settings,
  ShellId,
  ShellInfo,
  Snippet,
  SnippetInput
} from './types'
import type { EditStatus, FileEntry, SftpStatus, TransferInfo } from './sftp'
import type { LogEntry, LogVerdict } from './logs'
import type { Snapshot, Workspace } from './snapshot'
import type { UpdateCandidate, UpdateCheck } from './update'
import type { RdpAudit } from './rdpAudit'
import type { AiRequest } from './ai'
import type { TunnelInfo } from './tunnel'

/** Administrator policy as the window sees it (main/policy.ts). */
export interface PolicySummary {
  managed: string[]
  disablePasswordSaving: boolean
  disableTelnet: boolean
  disableAgentForwarding: boolean
  disableUpdateCheck: boolean
}

/** App lock state (main/lock/lock.ts). */
/** Settings > Security > Password managers. */
export interface PasswordManagerStatus {
  tools: VaultToolStatus[]
  /** The SSH agent Fuyplex would use: running, and the comments of its keys. */
  agent: { name: string; running: boolean; keys: string[] }
}

export interface LockState {
  locked: boolean
  method: 'password' | 'hello' | 'none'
  masterEnabled: boolean
  helloAvailable: boolean
  /** False until Windows Hello was looked up (only when the lock or Settings needs it). */
  helloKnown: boolean
  failures: number
}

export const IPC = {
  createLocal: 'session:createLocal',
  createSsh: 'session:createSsh',
  sessionCwd: 'session:cwd',
  revealPath: 'session:revealPath',
  sessionLatency: 'session:latency',
  tunnelsList: 'tunnels:list',
  tunnelsClose: 'tunnels:close',
  write: 'session:write',
  resize: 'session:resize',
  shown: 'session:shown',
  close: 'session:close',
  data: 'session:data',
  exit: 'session:exit',
  hostsList: 'hosts:list',
  hostsSave: 'hosts:save',
  hostsRemove: 'hosts:remove',
  hostsMove: 'hosts:move',
  groupsList: 'groups:list',
  groupsAdd: 'groups:add',
  groupsRename: 'groups:rename',
  groupsRemove: 'groups:remove',
  promptHostKey: 'prompt:hostKey',
  promptHostKeyAnswer: 'prompt:hostKeyAnswer',
  promptAuth: 'prompt:auth',
  promptAuthAnswer: 'prompt:authAnswer',
  promptCancelled: 'prompt:cancelled',
  pickKeyFile: 'dialog:pickKeyFile',
  pickVaultFile: 'dialog:pickVaultFile',
  settingsGet: 'settings:get',
  settingsSave: 'settings:save',
  shellsList: 'shells:list',
  keybindingsOpen: 'keybindings:open',
  settingsOpenFile: 'settings:openFile',
  keybindingsGet: 'keybindings:get',
  keybindingsSave: 'keybindings:save',
  windowMinimize: 'window:minimize',
  windowMaximize: 'window:maximize',
  windowClose: 'window:close',
  windowToggleFullscreen: 'window:toggleFullscreen',
  windowGetFullscreen: 'window:getFullscreen',
  windowFullscreenChanged: 'window:fullscreenChanged',
  openExternal: 'shell:openExternal',
  appVersion: 'app:version',
  aiModels: 'ai:models',
  aiAsk: 'ai:ask',
  updateScan: 'update:scan',
  updatePick: 'update:pick',
  updateInstall: 'update:install',
  updateInfo: 'update:info',
  updateCheck: 'update:check',
  updateOpenPage: 'update:openPage',
  errorReport: 'errors:report',
  errorsGet: 'errors:get',
  errorsSave: 'errors:save',
  errorsClear: 'errors:clear',
  onboardingGet: 'onboarding:get',
  onboardingDone: 'onboarding:done',
  sftpOpen: 'sftp:open',
  sftpEdit: 'sftp:edit',
  sftpEditForce: 'sftp:editForce',
  sftpEditStop: 'sftp:editStop',
  sftpEdits: 'sftp:edits',
  editStatus: 'sftp:editStatus',
  sftpClose: 'sftp:close',
  sftpStatus: 'sftp:status',
  sftpHome: 'sftp:home',
  sftpList: 'sftp:list',
  sftpMkdir: 'sftp:mkdir',
  sftpRename: 'sftp:rename',
  sftpRemove: 'sftp:remove',
  localHome: 'local:home',
  localList: 'local:list',
  localMkdir: 'local:mkdir',
  localRename: 'local:rename',
  localTrash: 'local:trash',
  transferStart: 'transfer:start',
  transferCancel: 'transfer:cancel',
  transferRetry: 'transfer:retry',
  transferClear: 'transfer:clear',
  transferList: 'transfer:list',
  transferUpdate: 'transfer:update',
  rdpOpen: 'rdp:open',
  notify: 'app:notify',
  saveOutput: 'app:saveOutput',
  snippetsList: 'snippets:list',
  snippetsSave: 'snippets:save',
  snippetsRemove: 'snippets:remove',
  logsList: 'logs:list',
  logsRead: 'logs:read',
  logsTrash: 'logs:trash',
  logsOpenFolder: 'logs:openFolder',
  logsVerify: 'logs:verify',
  logsReadCast: 'logs:readCast',
  tabHold: 'tab:hold',
  tabMove: 'tab:move',
  tabTake: 'tab:take',
  tabClaim: 'tab:claim',
  tabArrived: 'tab:arrived',
  tabHeld: 'tab:held',
  sessionLoad: 'layout:sessionLoad',
  sessionSave: 'layout:sessionSave',
  historyLoad: 'layout:historyLoad',
  historySave: 'layout:historySave',
  workspacesList: 'layout:workspacesList',
  workspacesSave: 'layout:workspacesSave',
  workspacesRemove: 'layout:workspacesRemove',
  editorsDetect: 'app:editorsDetect',
  pickEditor: 'app:pickEditor',
  keysList: 'keys:list',
  keysGenerate: 'keys:generate',
  keysInstall: 'keys:install',
  globalHotkeyStatus: 'app:globalHotkeyStatus',
  serialPorts: 'app:serialPorts',
  containersList: 'containers:list',
  createContainer: 'session:createContainer',
  pwmStatus: 'pwm:status',
  pwmTest: 'pwm:test',
  pwmItems: 'pwm:items',
  pwmForget: 'pwm:forget',
  backupExport: 'backup:export',
  backupRead: 'backup:read',
  backupApply: 'backup:apply',
  syncInfo: 'backup:syncInfo',
  syncChoose: 'backup:syncChoose',
  syncForget: 'backup:syncForget',
  projectsList: 'projects:list',
  projectsSave: 'projects:save',
  projectsRemove: 'projects:remove',
  projectsActivate: 'projects:activate',
  evidenceList: 'evidence:list',
  evidenceAdd: 'evidence:add',
  evidenceNote: 'evidence:note',
  evidenceRemove: 'evidence:remove',
  projectReport: 'projects:report',
  captureScreenshot: 'projects:screenshot',
  listenerStart: 'listener:start',
  listenerStop: 'listener:stop',
  listenerList: 'listener:list',
  listenerAttach: 'listener:attach',
  listenerUpgrade: 'listener:upgrade',
  listenerReject: 'listener:reject',
  listenerConnection: 'listener:connection',
  lockState: 'lock:state',
  lockNow: 'lock:now',
  lockCheckHello: 'lock:checkHello',
  lockUnlockHello: 'lock:unlockHello',
  lockUnlockPassword: 'lock:unlockPassword',
  lockChanged: 'lock:changed',
  masterSet: 'lock:masterSet',
  masterRemove: 'lock:masterRemove',
  policyGet: 'policy:get',
  configChanged: 'config:changed'
} as const

/** What another Fuyplex window saved. */
export type ConfigKind = 'settings' | 'keybindings' | 'hosts' | 'snippets' | 'workspaces' | 'all'

export const ERROR_CODES = [
  'INVALID_ARGS',
  'INVALID_HOST',
  'INVALID_GROUP',
  'HOTKEY_TAKEN',
  'NOT_SSH',
  'NOT_RDP',
  'NOT_READY',
  'FS_NOT_FOUND',
  'FS_DENIED',
  'FS_EXISTS',
  'FS_FAILED',
  'RDP_FAILED',
  'RDP_NO_CLIENT',
  'UPDATE_EXPIRED',
  'UPDATE_CHANGED',
  'UPDATE_BLOCKED',
  'UPDATE_NOT_NEWER',
  'INSPECT_FAILED',
  'NOT_A_FILE',
  'AI_DISABLED',
  'AI_NOT_RUNNING',
  'AI_FAILED',
  'AI_TIMEOUT',
  'AI_NO_MODEL',
  'SECRETS_UNAVAILABLE',
  'LOCKED',
  'WRONG_PASSWORD',
  'POLICY_BLOCKED',
  'SESSION_LIMIT',
  'SPAWN_FAILED',
  'SHELL_NOT_FOUND',
  'LOG_OPEN',
  'TOO_LARGE',
  'KEYGEN_FAILED',
  'OPEN_FAILED',
  'NOT_A_BACKUP',
  'BACKUP_TOO_NEW',
  'BAD_PASSPHRASE',
  'WEAK_PASSPHRASE',
  'NOTHING_FOUND',
  'IMPORT_EXPIRED',
  'NO_PROJECT',
  'PORT_IN_USE',
  'FEATURE_OFF'
] as const

/** Extract a known error code from an Electron-wrapped remote error message. */
export function extractErrorCode(message: string): string | null {
  // A cloud CLI's failure in plain words ("CLOUD:AWS: not signed in…") goes through whole.
  const cloud = /(?:^|Error: )(CLOUD:[\s\S]{1,600})$/.exec(message)
  if (cloud) return cloud[1]
  const m = /: (?:Error: )?([A-Z_]+)$/.exec(message)
  return m && (ERROR_CODES as readonly string[]).includes(m[1]) ? m[1] : null
}

/** A tab on its way to another window; only the windows read it (see layout/movedTab). */
export type MovedTab = Record<string, unknown>
/** 'only-tab': the window has no other tab, so a window of its own would change nothing. */
export type TabMoveResult = 'moved' | 'only-tab'

export interface FuyplexApi {
  /** True only when launched by the e2e harness (FUYPLEX_E2E=1). */
  isE2E: boolean
  /** Windows build number (e.g. 22631) for the ConPTY hint; null elsewhere. */
  windowsBuild: number | null
  /** process.platform: win32, linux or darwin (Windows-only features are hidden elsewhere). */
  platform: string
  lockState(): Promise<LockState>
  lockNow(): Promise<boolean>
  /** Looks Windows Hello up, for Settings > Security. */
  checkHello(): Promise<LockState>
  unlockHello(): Promise<'verified' | 'canceled' | 'unavailable' | 'failed' | 'needs-password'>
  unlockPassword(password: string): Promise<boolean>
  /** Sets or changes the master password (`current` when one is set). */
  setMasterPassword(current: string | null, next: string): Promise<LockState>
  removeMasterPassword(current: string): Promise<LockState>
  onLockChanged(cb: (s: LockState) => void): () => void
  /** Another window saved settings, hosts, … : load them again. */
  onConfigChanged(cb: (kind: ConfigKind) => void): () => void
  /** This window was opened for a tab from another window (`tabTake`). */
  movedTab: boolean
  /** Holds back these sessions' output; true once all output before that has arrived. */
  tabHold(ids: string[]): Promise<boolean>
  /** `at`: where the tab was dropped (screen), null = a new window. `last`: the window's only tab. */
  tabMove(p: {
    ids: string[]
    tab: MovedTab
    at: { x: number; y: number } | null
    last: boolean
  }): Promise<TabMoveResult>
  tabTake(): Promise<MovedTab | null>
  /** This window shows these sessions now: the held output follows. */
  tabClaim(ids: string[]): void
  onTabArrived(cb: (tab: MovedTab) => void): () => void
  /** Settings an administrator manages (Group Policy) and the rules that are not settings. */
  getPolicy(): Promise<PolicySummary>
  /** `shell` is the executable actually started (may differ from the setting). */
  /**
   * `shell` picks a terminal type; omitted = the default shell from Settings.
   * `startIn` is a folder another pane reported (unusable ones start at home).
   */
  createLocal(
    cols: number,
    rows: number,
    shell?: ShellId,
    startIn?: string,
    /** As administrator, inside the tab (Windows, after UAC). */
    admin?: boolean,
    /** The terminal already shows text: go on below it. */
    below?: boolean
    /** `promptKey`: what the shell shows with each of its own prompts (see HomePrompt). */
  ): Promise<{ id: string; shell: string; promptKey: string }>
  /** The session's current folder when main can find it out (SSH on Linux), else null. */
  sessionCwd(id: string): Promise<string | null>
  /** Shows a path printed in a local terminal in the file manager; false = no such file. */
  revealPath(id: string, path: string, cwd: string | null): Promise<boolean>
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  /** `count` more characters of the session's output are on screen (see SessionManager). */
  sessionShown(id: string, count: number): void
  close(id: string): void
  onData(cb: (id: string, data: string) => void): () => void
  listHosts(): Promise<Host[]>
  saveHost(h: HostInput): Promise<Host>
  removeHost(id: string): Promise<void>
  /** Moves a host into a group (created when new) or out of all groups (null). */
  moveHost(id: string, group: string | null): Promise<Host>
  /** Named groups, including empty ones. */
  listGroups(): Promise<string[]>
  /** Returns the stored spelling (an existing group wins, case-insensitive). */
  addGroup(name: string): Promise<string>
  renameGroup(from: string, to: string): Promise<void>
  /** Hosts of the group become ungrouped; they are never deleted. */
  removeGroup(name: string): Promise<void>
  onExit(cb: (id: string, code: number | null) => void): () => void
  createSsh(
    spec: { hostId: string } | { target: string },
    cols: number,
    rows: number,
    startIn?: string,
    /** Session to share the connection (and root shell) of, when splitting its pane. */
    from?: string,
    /** Connects again in the same terminal: its earlier output stays. */
    again?: boolean
  ): Promise<{ id: string }>
  onHostKeyPrompt(cb: (p: HostKeyRequest) => void): () => void
  answerHostKey(requestId: string, accept: boolean): Promise<void>
  onAuthPrompt(cb: (p: AuthRequest) => void): () => void
  answerAuth(requestId: string, value: string | null): Promise<void>
  /** Main closed the request (session ended); the dialog must close. */
  onPromptCancelled(cb: (requestId: string) => void): () => void
  /** Native open-file dialog (default ~/.ssh); null if cancelled. */
  pickKeyFile(): Promise<string | null>
  /** Asks for a KeePassXC database or key file; null when cancelled. */
  pickVaultFile(what: 'database' | 'keyFile'): Promise<string | null>
  getSettings(): Promise<Settings>
  /** Validated in main; resolves to the saved settings. */
  saveSettings(s: Settings): Promise<Settings>
  /** Shells detected on this Windows installation. */
  listShells(): Promise<ShellInfo[]>
  /** Create keybindings.json if missing and open it in the default editor. */
  openKeybindingsFile(): Promise<void>
  openSettingsFile(): Promise<void>
  getKeybindings(): Promise<Record<string, unknown>>
  /** Persist a diff vs defaults (validated in main); resolves to the merged effective map. */
  saveKeybindings(diff: Record<string, Action | null>): Promise<Record<string, Action>>
  windowMinimize(): void
  windowToggleMaximize(): void
  windowClose(): void
  windowToggleFullscreen(): void
  isFullscreen(): Promise<boolean>
  onFullscreenChanged(cb: (fullscreen: boolean) => void): () => void
  openExternal(url: string): void
  getVersion(): Promise<string>
  /** Round trip in ms of an SSH session; null when not SSH or unknown. */
  sessionLatency(id: string): Promise<number | null>
  /** Port forwards of all open SSH sessions. */
  tunnelsList(): Promise<TunnelInfo[]>
  /** Stops one forward; the session stays connected. */
  tunnelsClose(id: string): Promise<boolean>
  /** Models of the local Ollama (Settings > Features); fails with AI_NOT_RUNNING. */
  aiModels(): Promise<string[]>
  /** Asks the local model; the reply text. */
  aiAsk(r: Omit<AiRequest, 'model'>): Promise<string>
  /** Fuyplex installers already in Downloads / Desktop, checked. */
  updateScan(): Promise<UpdateCandidate[]>
  /** Lets the user choose an installer; null when cancelled. */
  updatePick(): Promise<UpdateCandidate | null>
  /** Installs a checked installer and restarts Fuyplex. */
  updateInstall(token: string, allowOlder?: boolean): Promise<void>
  updateInfo(): Promise<{
    version: string
    electron: string
    chrome: string
    node: string
    packaged: boolean
  }>
  /** Asks the update server for the newest version, once; downloads nothing. */
  updateCheck(): Promise<UpdateCheck>
  /** Opens the download page the last check returned, in the browser. */
  updateOpenPage(): Promise<void>
  /** An error in this window, for the local error report. */
  reportError(e: { message: string; stack?: string }): void
  /** The local error report: how many errors, and the text to send to support. */
  errorsGet(): Promise<{ count: number; report: string; enabled: boolean }>
  /** Saves the report to a file the user picks; false when cancelled. */
  errorsSave(): Promise<boolean>
  errorsClear(): Promise<void>
  /** True when this profile has not seen the Welcome window yet. */
  shouldWelcome(): Promise<boolean>
  /** The Welcome window was finished or skipped: never show it again by itself. */
  welcomeDone(): Promise<void>
  /** SFTP to a saved SSH host, or on an open SSH terminal's connection; progress comes through onSftpStatus. */
  sftpOpen(from: { hostId: string } | { sessionId: string }): Promise<{ id: string }>
  sftpClose(id: string): void
  /** Opens a remote file in the local editor; saves are uploaded. */
  sftpEdit(id: string, path: string): Promise<EditStatus>
  /** Uploads an edit although the file changed on the server. */
  sftpEditForce(editId: string): void
  sftpEditStop(editId: string): void
  sftpEdits(): Promise<EditStatus[]>
  onEditStatus(cb: (s: EditStatus) => void): () => void
  onSftpStatus(cb: (s: SftpStatus) => void): () => void
  sftpHome(id: string): Promise<string>
  sftpList(id: string, path: string): Promise<FileEntry[]>
  sftpMkdir(id: string, dir: string, name: string): Promise<void>
  sftpRename(id: string, path: string, name: string): Promise<void>
  /** Permanent: folders are removed with their contents. */
  sftpRemove(id: string, paths: string[]): Promise<void>
  localHome(): Promise<string>
  /** '' (DRIVES) lists the drives. */
  localList(path: string): Promise<FileEntry[]>
  localMkdir(dir: string, name: string): Promise<void>
  localRename(path: string, name: string): Promise<void>
  /** Moves to the Recycle Bin. */
  localTrash(paths: string[]): Promise<void>
  /** Full path of a file dropped from Explorer (empty when not a local file). */
  pathForFile(file: File): string
  /**
   * Copies `sources` (on `from`) into `targetDir` (on `to`). Each side is an SFTP
   * session id or null for this PC; `owner` is the pane whose list shows them.
   */
  startTransfer(t: {
    owner: string
    from: string | null
    to: string | null
    sources: string[]
    targetDir: string
  }): Promise<TransferInfo[]>
  cancelTransfer(id: string): void
  retryTransfer(id: string, overwrite: boolean): void
  /** Drops finished transfers of one pane. */
  /** `closed`: the pane is gone; its running copies stop and leave no part files. */
  clearTransfers(owner: string, closed?: boolean): void
  listTransfers(): Promise<TransferInfo[]>
  onTransfer(cb: (t: TransferInfo) => void): () => void
  /** Opens a saved RDP host in the Windows Remote Desktop client. */
  /** Opens Remote Desktop; returns the server's RDP security check when it ran. */
  rdpOpen(hostId: string): Promise<RdpAudit | null>
  /** Desktop notification; clicking it brings Fuyplex to the front. */
  notify(title: string, body: string): void
  /** Asks where to save `text`; false when the user cancelled. */
  saveOutput(name: string, text: string): Promise<boolean>
  listSnippets(): Promise<Snippet[]>
  saveSnippet(s: SnippetInput): Promise<Snippet>
  removeSnippet(id: string): Promise<void>
  /** Session logs in the log folder (newest first) and where that folder is. */
  listLogs(): Promise<{ dir: string; logs: LogEntry[] }>
  /** A log's text (its end when it is very long). */
  readLog(name: string): Promise<{ text: string; truncated: boolean }>
  /** Moves logs to the Recycle Bin. */
  trashLogs(names: string[]): Promise<void>
  openLogFolder(): void
  /** Checks a log against the SHA-256 written when it closed. */
  verifyLog(name: string): Promise<LogVerdict>
  /** The asciinema recording (JSON lines) of a log. */
  readCast(name: string): Promise<string>
  /** Tabs saved at the end of the last run, or null. */
  loadSession(): Promise<Snapshot | null>
  /** Stores the current tabs (null forgets them). */
  saveSession(s: Snapshot | null): void
  /** What the terminals of the last run showed, by their pane id in that session. */
  loadHistory(): Promise<Record<string, string>>
  /** Stores it encrypted (null forgets it). */
  saveHistory(h: Record<string, string> | null): void
  listWorkspaces(): Promise<Workspace[]>
  /** Adds (no id) or replaces a workspace. */
  saveWorkspace(w: { id?: string; name: string; snapshot: Snapshot }): Promise<Workspace>
  removeWorkspace(id: string): Promise<void>
  /** Editors found in their usual install folders. */
  detectEditors(): Promise<Array<{ name: string; path: string }>>
  /** Asks for an editor .exe; null when cancelled. */
  pickEditor(): Promise<string | null>
  /** Whether the system-wide shortcut is registered ('taken': another program has it). */
  globalHotkeyStatus(): Promise<'off' | 'ok' | 'taken' | 'invalid'>
  /** COM ports on this PC. */
  serialPorts(): Promise<Array<{ path: string; label: string }>>
  /**
   * Running Docker/Podman containers and the pods of a kube context (null: current).
   * `only` asks one engine and reports the other as not installed.
   */
  containersList(context: string | null, only?: 'docker' | 'k8s'): Promise<ContainerLists>
  /**
   * A shell inside a container or pod (docker exec / kubectl exec) as a terminal session.
   * `startIn` is a folder in the container (one that is gone is ignored).
   */
  createContainer(
    target: ContainerTarget,
    cols: number,
    rows: number,
    startIn?: string
  ): Promise<{ id: string }>
  /** Password manager tools found on this PC, and the SSH agent's keys. */
  pwmStatus(): Promise<PasswordManagerStatus>
  /** Fetches a reference's password to check it works; only its length comes back. */
  pwmTest(ref: VaultRef): Promise<VaultTestResult>
  /** A manager's entries as hosts to add, without passwords (asks to unlock it when needed). */
  pwmItems(source: VaultListSource): Promise<VaultItemsResult>
  /** Forgets unlocked password managers (Bitwarden session, KeePassXC passwords). */
  pwmForget(): Promise<void>
  /** Key pairs in ~/.ssh. */
  listKeys(): Promise<KeyInfo[]>
  /** New ed25519 pair in ~/.ssh; FS_EXISTS when the name is taken. */
  generateKey(k: { name: string; comment: string; passphrase: string | null }): Promise<KeyInfo>
  /** Adds a key to a saved SSH host's authorized_keys. */
  installKey(
    hostId: string,
    name: string
  ): Promise<{ ok: true; result: 'added' | 'present' } | { ok: false; reason: string }>
  /** Asks where to save and writes the export; false when cancelled. */
  exportBackup(r: ExportRequest): Promise<boolean>
  /**
   * Reads an import source (a file the user picks, ~/.ssh/config, or PuTTY's
   * saved sessions) and returns what it holds; null when cancelled.
   */
  /** `cloud`: which account to read (source 'cloud' only). */
  readImport(source: ImportSource, cloud?: CloudRequest): Promise<ImportPreview | null>
  applyImport(r: ImportRequest): Promise<ImportResult>
  /** Settings > Import / Export > Sync folder. */
  syncInfo(): Promise<SyncInfo>
  /** Asks for a folder; null when cancelled. */
  chooseSyncFolder(): Promise<SyncInfo | null>
  forgetSyncFolder(): Promise<SyncInfo>
  /** Engagements and the active one's id. */
  listProjects(): Promise<{ projects: Project[]; active: string | null }>
  saveProject(p: ProjectInput): Promise<Project>
  removeProject(id: string): Promise<void>
  /** null leaves project mode. */
  activateProject(id: string | null): Promise<void>
  listEvidence(projectId: string): Promise<Evidence[]>
  /** Adds terminal output to the active project; NO_PROJECT when none is active. */
  addEvidence(e: {
    source: string
    cwd: string | null
    text?: string
    image?: string
    note?: string
  }): Promise<Evidence>
  noteEvidence(
    projectId: string,
    evidenceId: string,
    note: string,
    severity?: string | null
  ): Promise<void>
  /** Captures a region of the window as a base64 PNG (for screenshot evidence). */
  captureScreenshot(rect: { x: number; y: number; width: number; height: number }): Promise<string>
  removeEvidence(projectId: string, evidenceId: string): Promise<void>
  /** Asks where to save; null when cancelled. */
  exportReport(
    projectId: string,
    format: 'markdown' | 'html',
    redact: boolean
  ): Promise<{ redacted: number } | null>
  /** Reverse-shell listener: open a port (PORT_IN_USE if taken). */
  /** `ask`: accept each shell first (always on for 0.0.0.0). */
  startListener(port: number, bind: '127.0.0.1' | '0.0.0.0', ask: boolean): Promise<void>
  stopListener(port: number): Promise<void>
  listListeners(): Promise<{
    ports: { port: number; bind: '127.0.0.1' | '0.0.0.0' }[]
    connections: ListenerConnection[]
    /** This PC's IPv4 addresses, for the target's reverse-shell command. */
    addresses: string[]
  }>
  /** Closes a waiting shell the user did not accept. */
  rejectListener(connId: string): Promise<void>
  /** Attaches a caught connection to a session id for a new tab. */
  attachListener(connId: string, cols: number, rows: number): Promise<{ id: string }>
  /** Sends the TTY-upgrade commands to a listener session of the given size. */
  upgradeShell(sessionId: string, cols: number, rows: number): Promise<void>
  /** A shell connected to a listener; open a tab for it. */
  onListenerConnection(cb: (c: ListenerConnection) => void): () => void
}

export interface ListenerConnection {
  connId: string
  port: number
  remote: string
  at: number
  /** Waits for the user to accept it (a port open to the network, or one set to ask). */
  approval: boolean
}

export interface KeyInfo {
  name: string
  type: string
  comment: string
  fingerprint: string
  publicKey: string
  encrypted: boolean
}
