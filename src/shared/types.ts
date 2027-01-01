import type { LogRetention } from './logs'
import type { HighlightColor, HighlightRule } from './features'
import type { ListingKind } from './listing'
import type { PromptStyle } from './prompt'
import type { VaultRef } from './vault'
export interface Settings {
  fontFamily: string
  fontSize: number
  theme: 'dark' | 'light'
  shell: string | null
  /** Rows kept above the screen per terminal. */
  scrollback: number
  /** Colour scheme id from shared/schemes ('auto' follows the app theme). */
  colorScheme: string
  cursorStyle: 'block' | 'bar' | 'underline'
  cursorBlink: boolean
  /** Line height multiplier, 1.0-2.0. */
  lineHeight: number
  /** Extra pixels between characters, -2..8. */
  letterSpacing: number
  /** Least contrast between text and background (1 = colours as the program sent them). */
  minimumContrast: number
  /** Tell screen readers what the terminal prints. */
  screenReader: boolean
  /** Copy selected text to the clipboard as soon as it is selected. */
  copyOnSelect: boolean
  /** Where Enter and double-click open a host; Ctrl does the other one. */
  hostOpenIn: 'tab' | 'split'
  /** `ssh <saved host name>` in a local terminal connects with the saved sign-in. */
  savedHostCommand: boolean
  /** SSH terminals start cleared at the prompt; login text and su questions stay hidden. */
  cleanLogin: boolean
  /** A new tab starts in the folder of the terminal in front (same kind of shell only). */
  newTabSameFolder: boolean
  /** Ask before pasting text with line breaks (each line would run as a command). */
  pasteWarning: boolean
  /** Desktop notifications for OSC 9/777 and the bell while Fuyplex is in the background. */
  notifications: boolean
  /** Record every session to a text file in logDir. */
  sessionLogging: boolean
  /** Folder for session logs; null = Documents\Fuyplex logs. */
  logDir: string | null
  /** Prompt of local shells: the shell's own, a preset, or promptTemplate. */
  promptStyle: PromptStyle
  /** Used when promptStyle is 'custom' (see shared/prompt). */
  promptTemplate: string
  /** Colour user@host green and the folder blue. */
  promptColors: boolean
  /** Session logs older than this are deleted (by last write). */
  logRetention: LogRetention
  /** Days kept when logRetention is 'custom'. */
  logRetentionDays: number
  /** Write a SHA-256 next to each finished log, so changes to it can be detected. */
  logChecksums: boolean
  /** Also record sessions as asciinema .cast files (replayable with timing and colours). */
  castRecording: boolean
  /** Reopen the tabs, splits, connections and folders of the last run. */
  restoreSession: boolean
  /** Also bring back what the terminals showed (kept encrypted on this PC). */
  restoreHistory: boolean
  /** A system-wide key combination shows or hides Fuyplex. */
  globalHotkeyEnabled: boolean
  globalHotkey: string
  /** Paint words such as "error" or IP addresses in terminal output. */
  highlightEnabled: boolean
  highlightRules: HighlightRule[]
  /** Colour file names in ls -l / dir output (shared/listing.ts). */
  listingColors: boolean
  listingPalette: Record<ListingKind, HighlightColor>
  /** Notify when a command that ran this long finishes while Fuyplex is in the background. */
  commandNotify: boolean
  commandNotifySeconds: number
  /** SFTP: edit remote files in a local editor; saved changes are uploaded. */
  remoteEditEnabled: boolean
  /** SFTP opened from a terminal goes to the folder the terminal goes to. */
  sftpFollowTerminal: boolean
  /** Editor for remote files; "" = the program Windows uses for the file type. */
  externalEditor: string
  /** Find text in every open terminal (Ctrl+Shift+F). */
  globalSearchEnabled: boolean
  /** Docker / Podman containers and Kubernetes pods in the palette and the Terminals window. */
  containersEnabled: boolean
  /** Port forwards of saved hosts and the Tunnels window. */
  tunnelsEnabled: boolean
  /** Host passwords read from 1Password, Bitwarden or KeePassXC. */
  passwordManagersEnabled: boolean
  /** File panes for SSH hosts. */
  sftpEnabled: boolean
  /** Saved commands and macros: the palette, the button bar and their settings page. */
  snippetsEnabled: boolean
  /** Local command-line automation, opt-in and scoped to explicitly chosen SSH hosts. */
  cliEnabled: boolean
  cliHostIds: string[]
  cliElevateHostIds: string[]
  /** Settings > SSH keys: create keys and install them on servers. */
  keyManagerEnabled: boolean
  /** Saved layouts that open several panes (and their commands) at once. */
  workspacesEnabled: boolean
  /** X server for SSH hosts with X11 forwarding on. */
  x11Display: string
  /**
   * SSH agent for agent logins and forwarding: 'auto' = Windows OpenSSH agent when it
   * runs, else Pageant.
   */
  sshAgent: SshAgentKind
  /** Accent colour: a preset name (src/shared/accent.ts) or #rrggbb. */
  accent: string
  /** Bar under the tabs with snippets marked for it. */
  buttonBarEnabled: boolean
  /** Folder new terminals open in (full Windows path); "" = the home folder. */
  defaultStartDir: string
  /** Project (engagement) mode: the Project tab, scope checks and evidence. */
  projectModeEnabled: boolean
  /** Warn in the terminal when a connection is outside the active project's scope. */
  scopeWarnings: boolean
  /** Check a server's SSH algorithms (weak ciphers, Terrapin) on connect. */
  sshAuditEnabled: boolean
  /** Reconnect an SSH session dropped by the network, keeping its tab. */
  autoReconnect: boolean
  /** Tell shells Fuyplex starts not to phone home (PowerShell / .NET telemetry and update checks). */
  shellTelemetryOff: boolean
  /** bash (Git Bash, WSL, MSYS2, Cygwin): case-insensitive Tab and `cd`. */
  caseInsensitiveCd: boolean
  /** Hosts tagged PRODUCTION: always ask before a multi-line paste or an AI agent step. */
  productionGuard: boolean
  /** The AI agent asks before a command that can delete data or stop something. */
  agentConfirmRisky: boolean
  /** Mark a tab that rang the bell or sent a notification while not looked at. */
  attentionBadges: boolean
  /** Hardening tips under the SSH security report. */
  sshAuditTips: boolean
  /** Lock Fuyplex at start and when idle (Windows Hello, or the master password when set). */
  lockEnabled: boolean
  /** Minutes without input before locking; 0 = only at start and on demand. */
  lockIdleMinutes: number
  /** Programs in the terminal (tmux, vim over SSH) may set the clipboard with OSC 52. */
  osc52Enabled: boolean
  /** Round-trip time in the corner of SSH terminals. */
  latencyIndicator: boolean
  /** Command timeline (Ctrl+Shift+Y): commands, duration and exit code, in memory only. */
  commandTimeline: boolean
  /** Search box (command palette) in the title bar; Ctrl+K works either way. */
  titleSearchBox: boolean
  /** Local AI assistant through Ollama on 127.0.0.1 (off by default). */
  aiEnabled: boolean
  /** Ollama model name; '' = the first one installed. */
  aiModel: string
  /** Port of Ollama on this PC. */
  aiPort: number
  /** The reverse-shell / raw listener (catch an incoming shell as a tab). */
  listenerEnabled: boolean
  /** Mask secrets (passwords, tokens, keys) in the written session log file too. */
  redactLogs: boolean
  /** Ask before closing the window while terminals or connections are open. */
  confirmClose: boolean
  /** Draw terminals with the GPU (WebGL); off = the slower DOM renderer (driver problems, RDP). */
  gpuAcceleration: boolean
  /** Show Sixel and iTerm2 inline images that programs print. */
  inlineImages: boolean
  /** SSH terminals: rz/sz (ZMODEM) and trz/tsz (trzsz) send and receive files. */
  terminalFileTransfer: boolean
  /** Ctrl+click opens web addresses and OSC 8 links in the browser. */
  clickableLinks: boolean
  /** Keep Fuyplex's own errors in a local file (Settings > About); never sent anywhere. */
  errorReports: boolean
}

/** A local command interpreter that can be started by node-pty. */
/** Stable shell kinds Fuyplex can start; ids are persisted in pane specs and actions. */
/**
 * A terminal type: 'pwsh', 'powershell', 'cmd', 'gitbash', 'wsl' (the default
 * distribution), 'wsl:<name>', 'vsdevcmd:<n>', 'vsdevps:<n>', 'msys2', 'cygwin',
 * 'nu', 'cmder', 'pwsh-preview'. Only ids main detected can be started.
 */
export type ShellId = string
export const isShellId = (v: unknown): v is ShellId =>
  typeof v === 'string' &&
  /^[a-z0-9][a-z0-9-]*(:[A-Za-z0-9][A-Za-z0-9._-]{0,63})?$/.test(v) &&
  v.length <= 80

/** How Fuyplex talks to a shell (folder reports, prompt). */
export type ShellKind =
  'pwsh' | 'powershell' | 'cmd' | 'gitbash' | 'bash' | 'zsh' | 'fish' | 'wsl' | 'other'

export interface ShellInfo {
  id: ShellId
  /** Executable name or an absolute executable path. */
  value: string
  /** User-facing name; never used to start a process. */
  label: string
  /** Menu section: Windows, Linux (WSL), Developer, Unix tools, Other shells. */
  group?: string
  /** Start-up arguments before Fuyplex's own (main only). */
  args?: string[]
  /** Extra environment (main only). */
  env?: Record<string, string>
  /** Integration kind when the executable name does not tell. */
  kind?: ShellKind
  /** PowerShell run before the prompt set-up (Developer PowerShell). */
  prelude?: string
  /** Can open as administrator in its a tab (UAC) (renderer copy only). */
  elevate?: boolean
}

/** Which SSH agent holds the user's keys. */
export type SshAgentKind = 'auto' | 'openssh' | 'pageant'
export const SSH_AGENT_KINDS: readonly SshAgentKind[] = ['auto', 'openssh', 'pageant']

/** kerberos: GSSAPI with the Windows sign-in's Kerberos ticket, through Windows OpenSSH. */
export type AuthKind = 'password' | 'key' | 'agent' | 'interactive' | 'kerberos'

/** ssh hosts open as a terminal or an SFTP browser; rdp hosts launch mstsc.exe. */
/** Longest group name the store accepts. */
export const MAX_GROUP_NAME = 60

export type Protocol = 'ssh' | 'rdp' | 'telnet' | 'serial'
export const PROTOCOLS: readonly Protocol[] = ['ssh', 'rdp', 'telnet', 'serial']
/** serial has no port: the line is set by `serial`. */
export const DEFAULT_PORT: Record<Protocol, number> = { ssh: 22, rdp: 3389, telnet: 23, serial: 0 }

/** Line settings of a serial host (the COM port is its `host`). */
export interface SerialSettings {
  baudRate: number
  dataBits: 5 | 6 | 7 | 8
  parity: 'none' | 'even' | 'odd' | 'mark' | 'space'
  stopBits: 1 | 2
}
export const DEFAULT_SERIAL: SerialSettings = {
  baudRate: 9600,
  dataBits: 8,
  parity: 'none',
  stopBits: 1
}
export const BAUD_RATES = [
  300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600
]

export function isSerialSettings(v: unknown): v is SerialSettings {
  if (typeof v !== 'object' || v === null) return false
  const s = v as Record<string, unknown>
  return (
    typeof s.baudRate === 'number' &&
    Number.isInteger(s.baudRate) &&
    s.baudRate >= 50 &&
    s.baudRate <= 4_000_000 &&
    [5, 6, 7, 8].includes(s.dataBits as number) &&
    ['none', 'even', 'odd', 'mark', 'space'].includes(s.parity as string) &&
    (s.stopBits === 1 || s.stopBits === 2)
  )
}

/** "COM3" (Windows serial port names). */
export const isComPort = (v: unknown): v is string =>
  typeof v === 'string' && /^COM\d{1,3}$/i.test(v)
/** Auth kinds valid per protocol. rdp: password = saved, interactive = mstsc asks. */
export const PROTOCOL_AUTH: Record<Protocol, readonly AuthKind[]> = {
  ssh: ['password', 'key', 'agent', 'interactive', 'kerberos'],
  rdp: ['password', 'interactive'],
  // The login happens in the terminal itself.
  telnet: ['interactive'],
  serial: ['interactive']
}

/** How an SSH host is reached when it cannot be reached directly. */
export type ProxySpec =
  | { type: 'socks5' | 'http'; host: string; port: number }
  /** Local command whose stdin/stdout carry the connection; %h and %p are the server. */
  | { type: 'command'; command: string }

export const MAX_PROXY_COMMAND = 500

export function isProxySpec(v: unknown): v is ProxySpec {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  if (o.type === 'command')
    return (
      typeof o.command === 'string' &&
      o.command.trim() !== '' &&
      o.command.length <= MAX_PROXY_COMMAND &&
      !/[\r\n\0]/.test(o.command)
    )
  return (
    (o.type === 'socks5' || o.type === 'http') &&
    typeof o.host === 'string' &&
    o.host.trim() !== '' &&
    o.host.length <= 255 &&
    !/[\s/]/.test(o.host) &&
    typeof o.port === 'number' &&
    Number.isInteger(o.port) &&
    o.port >= 1 &&
    o.port <= 65535
  )
}

/** Environment label shown as a colour on the host and its tabs (prod asks before risky actions). */
export const HOST_TAGS = ['prod', 'staging', 'test', 'lab'] as const
export type HostTag = (typeof HOST_TAGS)[number]
export const isHostTag = (v: unknown): v is HostTag =>
  typeof v === 'string' && (HOST_TAGS as readonly string[]).includes(v)
export const HOST_TAG_LABEL: Record<HostTag, string> = {
  prod: 'Production',
  staging: 'Staging',
  test: 'Test',
  lab: 'Lab'
}

export interface Host {
  id: string
  protocol: Protocol
  name: string
  host: string
  port: number
  username: string
  group: string | null
  auth: AuthKind
  keyPath: string | null
  hasSecret: boolean
  /** SSH only: another saved SSH host to connect through (ProxyJump). */
  jumpHostId: string | null
  /** SSH only: tunnels opened while a terminal to this host is connected. */
  forwards: Forward[]
  /** Key combination that opens the host from anywhere in Fuyplex, or null. */
  hotkey: string | null
  /** SSH only: forward X11 programs to the X server on this PC. */
  x11: boolean
  /** SSH only: let the server use this PC's SSH agent (ssh -A). Never taken from a file. */
  agentForward: boolean
  /**
   * SSH only: connect with Windows OpenSSH (ssh.exe) instead of the built-in client, for
   * SSH certificates and security keys (FIDO2). SFTP still works; no latency indicator.
   */
  systemSsh: boolean
  /** serial only: line settings. */
  serial: SerialSettings | null
  /** Environment colour, or null. */
  tag: HostTag | null
  /** SSH only: reach the server through a proxy (ignored when a jump host is set). */
  proxy: ProxySpec | null
  /**
   * SSH and RDP: take the password (or key passphrase) from a password manager when
   * connecting instead of saving it; null = saved in Fuyplex or asked.
   */
  vault: VaultRef | null
  /** SSH only: become root right after the login, with `su -` or `sudo -i`; null = no. */
  elevate: Elevation | null
  /** A password for `elevate` is saved (root's for su, the user's own for sudo). */
  hasRootSecret: boolean
}

export type Elevation = 'su' | 'sudo'

export const isElevation = (v: unknown): v is Elevation => v === 'su' || v === 'sudo'

/**
 * L: 127.0.0.1:bindPort here → host:port seen from the server (ssh -L).
 * R: bindPort on the server → host:port seen from this PC (ssh -R).
 * D: SOCKS5 proxy on 127.0.0.1:bindPort through the server (ssh -D); host/port unused.
 */
export interface Forward {
  type: 'L' | 'R' | 'D'
  bindPort: number
  host: string
  port: number
}
export const MAX_FORWARDS = 20

export interface HostInput {
  id?: string
  /** Defaults to 'ssh'. */
  protocol?: Protocol
  name: string
  host: string
  port: number
  username: string
  group: string | null
  auth: AuthKind
  keyPath: string | null
  /** Defaults to none. */
  jumpHostId?: string | null
  /** Defaults to none. */
  forwards?: Forward[]
  /** Defaults to none. Must be unique across hosts. */
  hotkey?: string | null
  /** Defaults to off. */
  x11?: boolean
  /** Defaults to off. */
  agentForward?: boolean
  /** Defaults to off. */
  systemSsh?: boolean
  /** Required for serial hosts. */
  serial?: SerialSettings | null
  /** undefined = keep, null = remove, string = set (password or passphrase) */
  secret?: string | null
  tag?: HostTag | null
  proxy?: ProxySpec | null
  /** undefined = keep, null = none. A reference removes the saved secret. */
  vault?: VaultRef | null
  /** undefined = keep, null = none. */
  elevate?: Elevation | null
  /** undefined = keep, null = remove, string = set. Needs `elevate`. */
  rootSecret?: string | null
}

export interface HostKeyPrompt {
  host: string
  port: number
  fingerprint: string
  kind: 'new' | 'changed'
  previous: string | null
}

export interface AuthPrompt {
  title: string
  prompt: string
  echo: boolean
}

export type HostKeyRequest = HostKeyPrompt & { requestId: string }
export type AuthRequest = AuthPrompt & { requestId: string }

/**
 * macOS Terminal uses SF Mono / Menlo, which may not be shipped. Meslo (Menlo's open
 * relative) is bundled and the default; see shared/fonts.ts for the others.
 */
export { DEFAULT_TERMINAL_FONT as TERMINAL_FONT } from './fonts'

/**
 * Scrollback limits. Each row costs about 1.4 KB at 120 columns, so 100,000 rows
 * is ~140 MB per terminal at most; the maximum keeps one pane below ~1.4 GB.
 * The default is for new installs: every line is also in the session log.
 */
export const DEFAULT_SCROLLBACK = 20_000
export const MIN_SCROLLBACK = 1_000
export const MAX_SCROLLBACK = 1_000_000

/** A saved command, typed into the focused terminal from the palette. */
export interface Snippet {
  id: string
  name: string
  command: string
  /** Press Enter after typing it. */
  run: boolean
  /** The command is a macro (src/shared/macro.ts): steps with wait:, sleep:, ask:. */
  macro?: boolean
  /** Shown as a button on the button bar. */
  bar?: boolean
}
export type SnippetInput = Omit<Snippet, 'id'> & { id?: string }
