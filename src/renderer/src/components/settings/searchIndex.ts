/**
 * What "Search settings" finds. `text` is the setting's label exactly as its pane shows
 * it (the result scrolls to that text); `terms` are other words people search with.
 * tests/unit/settingsSearch.test.ts checks every label of the panes is listed here and
 * that each `text` is really in its pane.
 */
import type { Settings } from '../../../../shared/types'

/** The settings that decide which others their pane shows. */
export type SettingsView = Pick<
  Settings,
  | 'aiEnabled'
  | 'commandNotify'
  | 'highlightEnabled'
  | 'logRetention'
  | 'passwordManagersEnabled'
  | 'projectModeEnabled'
  | 'promptStyle'
  | 'remoteEditEnabled'
  | 'restoreSession'
  | 'sftpEnabled'
  | 'snippetsEnabled'
  | 'sshAuditEnabled'
>

export interface SettingsEntry {
  pane: string
  text: string
  terms?: string
  /** Its pane shows it only then; without this, always. */
  on?: (s: SettingsView) => boolean
}

export const SETTINGS_INDEX: readonly SettingsEntry[] = [
  // General
  { pane: 'General', text: 'Shell', terms: 'powershell cmd bash wsl git default terminal' },
  { pane: 'General', text: 'Start folder for new terminals', terms: 'directory cwd home path' },
  {
    pane: 'General',
    text: 'Connect saved hosts with the ssh command',
    terms: 'command type local terminal password saved customer'
  },
  {
    pane: 'General',
    text: 'Go straight to a clean prompt',
    terms: 'clear screen ssh login welcome motd root sudo su split quiet'
  },
  {
    pane: 'General',
    text: 'Open new tabs in the same folder',
    terms: 'new tab directory cwd working path start'
  },
  {
    pane: 'General',
    text: 'Open a host in',
    terms: 'split pane tab connect ctrl+enter panel same window'
  },
  {
    pane: 'General',
    text: 'Copy text as soon as it is selected',
    terms: 'clipboard copy on select'
  },
  {
    pane: 'General',
    text: 'Ask before pasting text with several lines',
    terms: 'paste warning multi-line multiline confirm risky dangerous rm hidden'
  },
  {
    pane: 'General',
    text: 'PRODUCTION hosts: always ask before a multi-line paste',
    terms: 'production guard prod confirm agent'
  },
  {
    pane: 'General',
    text: 'Desktop notifications from programs',
    terms: 'notify bell osc 9 777 toast'
  },
  { pane: 'General', text: 'Mark a tab when it rings the bell', terms: 'attention badge bell tab' },
  { pane: 'General', text: 'Ask before closing Fuyplex', terms: 'confirm close quit exit' },
  { pane: 'General', text: 'Ctrl+click opens web addresses', terms: 'links url hyperlink browser' },
  {
    pane: 'General',
    text: 'Keep a local error report',
    terms: 'crash errors bug report diagnostics support'
  },
  { pane: 'General', text: 'Show images that programs print', terms: 'sixel iterm2 inline images' },
  {
    pane: 'General',
    text: 'Draw terminals with the graphics card',
    terms: 'gpu webgl acceleration flicker rendering'
  },
  {
    pane: 'General',
    text: 'Record every session to a text file',
    terms: 'logging logs session log'
  },
  { pane: 'General', text: 'Log folder', terms: 'logs directory path' },
  {
    pane: 'General',
    text: 'Seal each finished log with a SHA-256',
    terms: 'checksum hash integrity evidence'
  },
  {
    pane: 'General',
    text: 'Also record sessions with timing and colours',
    terms: 'asciinema cast replay'
  },
  { pane: 'General', text: 'Mask secrets', terms: 'redact passwords tokens keys logs' },
  { pane: 'General', text: 'Keep logs for', terms: 'retention delete old logs days' },
  {
    pane: 'General',
    text: 'Days to keep',
    terms: 'retention custom days',
    on: (s) => s.logRetention === 'custom'
  },

  // Appearance
  {
    pane: 'Appearance',
    text: 'Show a search box in the title bar',
    terms: 'command palette ctrl+k'
  },
  {
    pane: 'Appearance',
    text: 'Font',
    terms:
      'typeface font family meslo menlo mac jetbrains fira cascadia hack source code pro plex ubuntu iosevka consolas dejavu'
  },
  { pane: 'Appearance', text: 'Font size', terms: 'zoom text size bigger smaller' },
  { pane: 'Appearance', text: 'Theme', terms: 'dark light mode' },
  { pane: 'Appearance', text: 'Accent colour', terms: 'color accent highlight' },
  { pane: 'Appearance', text: 'Terminal colours', terms: 'color scheme palette theme' },
  {
    pane: 'Appearance',
    text: 'Colour file lists (ls -l, dir) in every terminal',
    terms: 'color ls dir folders directories links executables listing ls_colors mac'
  },
  { pane: 'Appearance', text: 'Cursor', terms: 'caret block bar underline' },
  { pane: 'Appearance', text: 'Blinking cursor', terms: 'blink caret' },
  { pane: 'Appearance', text: 'Line height', terms: 'spacing lines' },
  { pane: 'Appearance', text: 'Letter spacing (px)', terms: 'character spacing' },
  {
    pane: 'Appearance',
    text: 'Text contrast',
    terms: 'readable accessibility minimum contrast colours wcag'
  },
  {
    pane: 'Appearance',
    text: 'Screen reader support',
    terms: 'accessibility nvda jaws narrator blind voice'
  },
  {
    pane: 'Appearance',
    text: 'Scrollback (lines kept per terminal)',
    terms: 'history buffer lines'
  },

  // Prompt
  { pane: 'Prompt', text: 'Style', terms: 'prompt ps1 look macos linux minimal' },
  {
    pane: 'Prompt',
    text: 'Template',
    terms: 'custom prompt ps1 user host cwd',
    on: (s) => s.promptStyle === 'custom'
  },
  {
    pane: 'Prompt',
    text: 'Colours (name green, folder blue)',
    terms: 'prompt colors',
    on: (s) => s.promptStyle !== 'shell'
  },

  // Features
  {
    pane: 'General',
    text: 'Restore tabs, splits, connections and folders on start',
    terms: 'session restore reopen'
  },
  {
    pane: 'General',
    text: 'Bring back what the terminals showed',
    terms: 'history scrollback restore output',
    on: (s) => s.restoreSession
  },
  { pane: 'Features', text: 'SFTP file panels', terms: 'files upload download switch off' },
  { pane: 'Features', text: 'Tunnels (SSH port forwards', terms: 'port forwarding socks' },
  {
    pane: 'Features',
    text: 'Containers: open a shell in Docker, Podman and Kubernetes',
    terms: 'docker podman kubectl k8s pods'
  },
  {
    pane: 'Features',
    text: 'Password managers: sign in with 1Password, Bitwarden or KeePassXC',
    terms: 'vault keepass op bw switch off'
  },
  {
    pane: 'Features',
    text: 'Local command-line automation (CLI)',
    terms: 'ssh exec headless hosts automation root sudo'
  },
  { pane: 'Features', text: 'Snippets and macros', terms: 'saved commands' },
  {
    pane: 'General',
    text: 'Highlighting rules',
    terms: 'highlight regex colour keyword',
    on: (s) => s.highlightEnabled
  },
  { pane: 'Features', text: 'Workspaces (saved layouts', terms: 'layouts workspace' },
  {
    pane: 'Features',
    text: 'System-wide shortcut shows or hides Fuyplex',
    terms: 'global hotkey quake'
  },
  {
    pane: 'General',
    text: 'Notify when a long command finishes',
    terms: 'command notification done'
  },
  {
    pane: 'General',
    text: 'Commands longer than (seconds)',
    terms: 'long command threshold',
    on: (s) => s.commandNotify
  },
  {
    pane: 'Features',
    text: 'Button bar under the tabs',
    terms: 'snippets macros buttons',
    on: (s) => s.snippetsEnabled
  },
  { pane: 'Features', text: 'Find in all terminals', terms: 'global search ctrl+shift+f' },
  {
    pane: 'Features',
    text: 'Highlight words and addresses in output',
    terms: 'highlighting regex colour rules ip'
  },
  {
    pane: 'Features',
    text: 'SFTP: edit remote files in a local editor',
    terms: 'remote edit vscode notepad',
    on: (s) => s.sftpEnabled
  },
  {
    pane: 'Connections',
    text: 'SFTP: follow the folder of the terminal',
    terms: 'cd working directory sync files panel',
    on: (s) => s.sftpEnabled
  },
  {
    pane: 'Connections',
    text: 'Editor',
    terms: 'external editor program',
    on: (s) => s.sftpEnabled && s.remoteEditEnabled
  },
  {
    pane: 'Features',
    text: 'Project (engagement) mode',
    terms: 'pentest engagement evidence scope'
  },
  {
    pane: 'Features',
    text: "Warn when a connection is outside the active project's scope",
    terms: 'scope warning',
    on: (s) => s.projectModeEnabled
  },
  { pane: 'Features', text: 'Local AI assistant', terms: 'ollama llm ai ctrl+shift+i' },
  {
    pane: 'Features',
    text: 'Agent: ask before a command that can delete data',
    terms: 'ai agent risky confirm',
    on: (s) => s.aiEnabled
  },
  { pane: 'Features', text: 'Model', terms: 'ai ollama model', on: (s) => s.aiEnabled },
  { pane: 'Features', text: 'Ollama port', terms: 'ai port 11434', on: (s) => s.aiEnabled },
  {
    pane: 'Connections',
    text: "Check a server's security on connect",
    terms: 'audit ssh ciphers terrapin rdp nla'
  },
  {
    pane: 'Connections',
    text: 'Add hardening tips with sources',
    terms: 'audit tips hardening',
    on: (s) => s.sshAuditEnabled
  },
  {
    pane: 'General',
    text: 'Let programs in the terminal set the clipboard',
    terms: 'osc 52 osc52 tmux clipboard'
  },
  {
    pane: 'General',
    text: 'Stop shells from calling home',
    terms: 'telemetry privacy powershell dotnet'
  },
  { pane: 'General', text: 'Ignore letter case in bash', terms: 'case insensitive completion cd' },
  { pane: 'Features', text: 'Command timeline', terms: 'history ctrl+shift+y exit code duration' },
  { pane: 'Features', text: 'Show the round trip (latency)', terms: 'ping latency ms' },
  {
    pane: 'Connections',
    text: 'Reconnect an SSH session the network dropped',
    terms: 'auto reconnect'
  },
  {
    pane: 'Features',
    text: 'Reverse-shell listener',
    terms: 'listener netcat nc catch shell ctf pentest'
  },
  {
    pane: 'Features',
    text: 'SSH keys (create keys and install them on servers)',
    terms: 'key manager ssh-keygen'
  },
  { pane: 'Connections', text: 'X server for X11 forwarding', terms: 'x11 display vcxsrv' },
  {
    pane: 'Features',
    text: 'SSH terminals: rz / sz (ZMODEM) and trz / tsz (trzsz) send and receive files',
    terms: 'zmodem lrzsz trzsz upload download file transfer'
  },
  { pane: 'Connections', text: 'SSH agent', terms: 'pageant putty openssh agent forwarding keys' },

  // Security
  {
    pane: 'Security',
    text: 'Lock Fuyplex when it starts and when I am away',
    terms: 'lock screen windows hello idle'
  },
  { pane: 'Security', text: 'Lock after', terms: 'idle timeout minutes' },
  { pane: 'Security', text: 'Master password', terms: 'vault encryption saved passwords' },
  {
    pane: 'Security',
    text: 'Password managers',
    terms: '1password bitwarden keepass keepassxc op bw vault secret reference ssh agent keys',
    on: (s) => s.passwordManagersEnabled
  },

  // Panes without a Save button
  { pane: 'Shortcuts', text: 'Shortcuts', terms: 'keyboard keybindings hotkeys keys' },
  { pane: 'Snippets', text: 'Snippets', terms: 'commands macros saved commands' },
  { pane: 'Workspaces', text: 'Workspaces', terms: 'layouts saved tabs' },
  { pane: 'SSH keys', text: 'SSH keys', terms: 'ed25519 key generate install public key' },
  { pane: 'Import / Export', text: 'Export', terms: 'backup save copy move pc' },
  { pane: 'Import / Export', text: 'Sync folder', terms: 'sync onedrive dropbox syncthing' },
  {
    pane: 'Import / Export',
    text: 'Import / Export',
    terms: 'putty mobaxterm ssh config csv import'
  },
  { pane: 'Update', text: 'Check for updates', terms: 'update version new release upgrade' },
  {
    pane: 'About',
    text: 'Free and open source',
    terms: 'open source apache licence github source code'
  },
  { pane: 'About', text: 'Error report', terms: 'crash errors support diagnostics' },
  { pane: 'About', text: 'Open keybindings.json', terms: 'keybindings file json' }
]

/** Entries that match every word of the query, best first; `shown` leaves out hidden ones. */
export function searchSettings(query: string, shown?: SettingsView): SettingsEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const scored: Array<{ e: SettingsEntry; score: number }> = []
  for (const e of SETTINGS_INDEX) {
    if (shown && e.on && !e.on(shown)) continue
    const label = e.text.toLowerCase()
    const hay = `${label} ${e.pane.toLowerCase()} ${e.terms ?? ''}`
    if (!words.every((w) => hay.includes(w))) continue
    // Label words first, then the start of a label word, then extra terms.
    let score = 0
    for (const w of words) {
      if (label.startsWith(w)) score += 4
      else if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(label)) score += 3
      else if (label.includes(w)) score += 2
      else score += 1
    }
    scored.push({ e, score })
  }
  return scored.sort((a, b) => b.score - a.score).map((x) => x.e)
}
